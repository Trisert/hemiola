mod hmp2;
mod render;

use std::{env, fs, process};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("validate") if args.len() == 2 => {
            fs::read(&args[1]).map_err(|e| e.to_string()).and_then(|b| {
                hmp2::Project::parse(&b).map(|p| {
                    println!(
                        "HMP2 valido: {} frame, {} canali, {} eventi; backend Rust supporta solo preset FM 0..3 e pluck 8..9, automazioni assenti",
                        p.frames, p.channels.len(), p.events.len()
                    )
                })
            })
        }
        Some("bench") => benchmark(&args[1..]),
        _ => Err("uso: rust-dsp-spike validate <file.hmp2> | bench <file.hmp2> --blood <libengine.so> [--stem N] [--warmup N] [--runs N] [--rtol F] [--atol F]".into()),
    };
    if let Err(e) = result {
        eprintln!("errore: {e}");
        process::exit(2);
    }
}

fn option(args: &[String], name: &str, default: &str) -> Result<String, String> {
    match args.iter().position(|v| v == name) {
        Some(i) => args.get(i + 1).cloned().ok_or_else(|| format!("{name} richiede un valore")),
        None => Ok(default.into()),
    }
}

fn benchmark(args: &[String]) -> Result<(), String> {
    if args.is_empty() {
        return Err("bench richiede un file HMP2".into());
    }
    let hmp = fs::read(&args[0]).map_err(|e| e.to_string())?;
    let project = hmp2::Project::parse(&hmp)?;
    let library = option(args, "--blood", "")?;
    if library.is_empty() {
        return Err("specificare --blood <libengine.so>".into());
    }
    let stem: i32 = option(args, "--stem", "-1")?.parse().map_err(|_| "stem non valido")?;
    let warmup: usize = option(args, "--warmup", "5")?.parse().map_err(|_| "warmup non valido")?;
    let runs: usize = option(args, "--runs", "30")?.parse().map_err(|_| "runs non valido")?;
    let rtol: f32 = option(args, "--rtol", "0.001")?.parse().map_err(|_| "rtol non valido")?;
    let atol: f32 = option(args, "--atol", "0.00001")?.parse().map_err(|_| "atol non valido")?;
    if runs == 0 || warmup > 10_000 || runs > 100_000 || !rtol.is_finite() || !atol.is_finite() || rtol < 0.0 || atol < 0.0 {
        return Err("warmup/runs o tolleranza fuori limite".into());
    }
    if stem < -1 || stem >= project.channels.len() as i32 {
        return Err("stem fuori range".into());
    }
    let mut blood = Blood::open(&library)?;
    let count = project.frames as usize * 2;
    let mut rust_out = vec![0.0; count];
    let mut blood_out = vec![0.0; count];
    for _ in 0..warmup {
        render::render(&project, stem, &mut rust_out)?;
        blood.call(&hmp, &mut blood_out, stem)?;
    }
    let mut rt = Vec::with_capacity(runs);
    let mut bt = Vec::with_capacity(runs);
    let (mut worst_abs, mut worst_rel, mut over_tol, mut nonfinite) = (0.0f32, 0.0f32, 0usize, 0usize);
    for i in 0..runs {
        if i % 2 == 0 {
            let start = std::time::Instant::now(); render::render(&project, stem, &mut rust_out)?;
            rt.push(start.elapsed().as_secs_f64() * 1000.0);
            let start = std::time::Instant::now(); blood.call(&hmp, &mut blood_out, stem)?;
            bt.push(start.elapsed().as_secs_f64() * 1000.0);
        } else {
            let start = std::time::Instant::now(); blood.call(&hmp, &mut blood_out, stem)?;
            bt.push(start.elapsed().as_secs_f64() * 1000.0);
            let start = std::time::Instant::now(); render::render(&project, stem, &mut rust_out)?;
            rt.push(start.elapsed().as_secs_f64() * 1000.0);
        }
        for (&a, &b) in rust_out.iter().zip(&blood_out) {
            if !a.is_finite() || !b.is_finite() { nonfinite += 1; continue; }
            let d = (a - b).abs();
            worst_abs = worst_abs.max(d);
            worst_rel = worst_rel.max(d / a.abs().max(b.abs()).max(atol));
            if d > atol + rtol * b.abs() { over_tol += 1; }
        }
    }
    println!("HMP2 sha256: {} (identico buffer passato ai due backend)", hex(&sha256(&hmp)));
    println!("config: frames={} channels={} events={} stem={} warmup={} runs={} rtol={} atol={}", project.frames, project.channels.len(), project.events.len(), stem, warmup, runs, rtol, atol);
    println!("Rust: median={:.3} ms p95={:.3} ms", percentile(&rt, 0.50), percentile(&rt, 0.95));
    println!("Blood: median={:.3} ms p95={:.3} ms", percentile(&bt, 0.50), percentile(&bt, 0.95));
    println!("numerica: max_abs={worst_abs:.8} max_rel={worst_rel:.8} oltre_tolleranza={over_tol}/{} non_finiti={nonfinite}", count * runs);
    let rust_peak=peak(&rust_out);let blood_peak=peak(&blood_out);
    println!("Rust peak={rust_peak:.8} Blood peak={blood_peak:.8} ceiling={:.8}",project.fx.ceiling);
    if nonfinite > 0 || !rust_out.iter().chain(&blood_out).all(|x| x.is_finite()) { return Err("output non finito".into()); }
    if rust_peak>project.fx.ceiling+1e-6||blood_peak>project.fx.ceiling+1e-6{return Err("limite ceiling superato".into());}
    if project.flags & 1 != 0 && (rust_out.last().copied().unwrap_or(1.0).abs() > 1e-6 || blood_out.last().copied().unwrap_or(1.0).abs() > 1e-6) {
        return Err("fade finale non rispettato".into());
    }
    Ok(())
}

fn peak(x: &[f32]) -> f32 { x.iter().fold(0.0f32, |p, v| p.max(v.abs())) }
fn percentile(v: &[f64], q: f64) -> f64 {
    let mut s = v.to_vec(); s.sort_by(f64::total_cmp);
    let rank = (s.len()-1) as f64 * q;
    let lower = rank.floor() as usize;
    s[lower] + (s[rank.ceil() as usize] - s[lower]) * rank.fract()
}
fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

#[cfg(unix)]
struct Blood { handle: *mut std::ffi::c_void, render: unsafe extern "C" fn(*const u8, usize, *mut f32, usize, u32, i32) -> u32, last_trap: unsafe extern "C" fn() -> i32 }
#[cfg(unix)]
impl Blood {
    fn open(path: &str) -> Result<Self, String> {
        use std::ffi::{CString, c_char, c_int, c_void};
        #[link(name = "dl")]
        unsafe extern "C" { fn dlopen(name: *const c_char, flags: c_int) -> *mut c_void; fn dlsym(h: *mut c_void, name: *const c_char) -> *mut c_void; fn dlerror() -> *const c_char; }
        let p = CString::new(path).map_err(|e| e.to_string())?;
        let sym = CString::new("render_project").unwrap();
        unsafe {
            let handle = dlopen(p.as_ptr(), 2);
            if handle.is_null() { return Err(format!("dlopen fallita: {}", std::ffi::CStr::from_ptr(dlerror()).to_string_lossy())); }
            let f = dlsym(handle, sym.as_ptr());
            let trap = dlsym(handle, c"blood_last_trap_code".as_ptr());
            if f.is_null() || trap.is_null() {
                unsafe extern "C" { fn dlclose(h: *mut c_void) -> i32; }
                dlclose(handle);
                return Err("simbolo render_project o blood_last_trap_code assente".into());
            }
            Ok(Self { handle, render: std::mem::transmute(f), last_trap: std::mem::transmute(trap) })
        }
    }
    fn call(&mut self, hmp: &[u8], out: &mut [f32], stem: i32) -> Result<(), String> {
        let code = unsafe { (self.render)(hmp.as_ptr(), hmp.len(), out.as_mut_ptr(), out.len(), 48_000, stem) };
        let trap = unsafe { (self.last_trap)() };
        if trap != 0 { return Err(format!("Blood trap {trap}")); }
        if code == 0 { Ok(()) } else { Err(format!("Blood render_project ritorna {code}")) }
    }
}
#[cfg(unix)]
impl Drop for Blood { fn drop(&mut self) { unsafe extern "C" { fn dlclose(h: *mut std::ffi::c_void) -> i32; } unsafe { dlclose(self.handle); } } }
#[cfg(not(unix))]
struct Blood;
#[cfg(not(unix))]
impl Blood { fn open(_: &str) -> Result<Self, String> { Err("loader dinamico implementato solo su Unix".into()) } fn call(&mut self, _: &[u8], _: &mut [f32], _: i32) -> Result<(), String> { unreachable!() } }

// Small self-contained SHA-256, used solely to identify the benchmark input.
fn sha256(input: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    let mut m=input.to_vec(); let bits=(m.len() as u64)*8; m.push(0x80); while m.len()%64!=56 {m.push(0)} m.extend_from_slice(&bits.to_be_bytes());
    let mut h=[0x6a09e667u32,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    for chunk in m.chunks_exact(64) {
        let mut w=[0u32;64]; for (i,x) in chunk.chunks_exact(4).enumerate(){w[i]=u32::from_be_bytes(x.try_into().unwrap());}
        for i in 16..64 {let x=w[i-15];let y=w[i-2];let s0=x.rotate_right(7)^x.rotate_right(18)^(x>>3);let s1=y.rotate_right(17)^y.rotate_right(19)^(y>>10);w[i]=w[i-16].wrapping_add(s0).wrapping_add(w[i-7]).wrapping_add(s1);}
        let (mut a,mut b,mut c,mut d,mut e,mut f,mut g,mut hh)=(h[0],h[1],h[2],h[3],h[4],h[5],h[6],h[7]);
        for i in 0..64 {let s1=e.rotate_right(6)^e.rotate_right(11)^e.rotate_right(25);let ch=(e&f)^(!e&g);let t1=hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);let s0=a.rotate_right(2)^a.rotate_right(13)^a.rotate_right(22);let maj=(a&b)^(a&c)^(b&c);let t2=s0.wrapping_add(maj);hh=g;g=f;f=e;e=d.wrapping_add(t1);d=c;c=b;b=a;a=t1.wrapping_add(t2);}
        for (i,v) in [a,b,c,d,e,f,g,hh].iter().enumerate(){h[i]=h[i].wrapping_add(*v);}
    }
    let mut out=[0;32];for(i,v)in h.iter().enumerate(){out[i*4..i*4+4].copy_from_slice(&v.to_be_bytes());}out
}

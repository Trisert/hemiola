//! Streaming PCM16 WAV analysis (parity with `hem analyze`, with agent-oriented metrics).
use serde_json::{Value, json};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::collections::VecDeque;
use std::sync::OnceLock;

const BLOCK_BYTES: usize = 64 * 1024;

#[derive(Clone, Copy)]
struct Biquad { b0: f64, b1: f64, b2: f64, a1: f64, a2: f64, z1: f64, z2: f64 }
impl Biquad {
    fn process(&mut self, x: f64) -> f64 {
        let y = self.b0*x + self.z1;
        self.z1 = self.b1*x - self.a1*y + self.z2;
        self.z2 = self.b2*x - self.a2*y;
        y
    }
    fn high_shelf(rate: f64) -> Self {
        let f=1681.974450955533; let q=0.7071752369554196; let gain=3.999843853973347;
        let w=2.0*std::f64::consts::PI*f/rate; let c=w.cos(); let s=w.sin();
        let a=10f64.powf(gain/40.0); let alpha=s/(2.0*q); let beta=2.0*a.sqrt()*alpha;
        let b0=a*((a+1.0)+(a-1.0)*c+beta); let b1=-2.0*a*((a-1.0)+(a+1.0)*c);
        let b2=a*((a+1.0)+(a-1.0)*c-beta); let a0=(a+1.0)-(a-1.0)*c+beta;
        Self { b0:b0/a0,b1:b1/a0,b2:b2/a0,a1:(-2.0*((a-1.0)-(a+1.0)*c))/a0,a2:((a+1.0)-(a-1.0)*c-beta)/a0,z1:0.0,z2:0.0 }
    }
    fn high_pass(rate: f64) -> Self {
        let f=38.13547087602444; let q=0.5003270373238773;
        let w=2.0*std::f64::consts::PI*f/rate; let c=w.cos(); let alpha=w.sin()/(2.0*q); let a0=1.0+alpha;
        Self { b0:((1.0+c)*0.5)/a0,b1:-(1.0+c)/a0,b2:((1.0+c)*0.5)/a0,a1:(-2.0*c)/a0,a2:(1.0-alpha)/a0,z1:0.0,z2:0.0 }
    }
}

fn u16(b:&[u8])->u16 { u16::from_le_bytes([b[0],b[1]]) }
fn u32(b:&[u8])->u32 { u32::from_le_bytes([b[0],b[1],b[2],b[3]]) }
fn round_to(v:f64,d:i32)->f64 { let f=10f64.powi(d); (v*f).round()/f }

/// 16-tap, four-phase windowed-sinc reconstruction. Each phase is normalized
/// independently; endpoint extension is constant, avoiding artificial edge ramps.
fn sinc(x: f64) -> f64 {
    if x.abs() < 1e-12 { 1.0 } else { (std::f64::consts::PI*x).sin()/(std::f64::consts::PI*x) }
}
fn fir4_coeffs() -> &'static [[f64;16];4] {
    static COEFFS: OnceLock<[[f64;16];4]> = OnceLock::new();
    COEFFS.get_or_init(|| {
        let mut phases=[[0.0;16];4];
        for (phase,coeffs) in phases.iter_mut().enumerate() {
            let center=7.0+phase as f64/4.0;
            let mut norm=0.0;
            for (i,c) in coeffs.iter_mut().enumerate() {
                let x=i as f64-center;
                let window=if x.abs()<=8.0 {0.42+0.5*(std::f64::consts::PI*x/8.0).cos()+0.08*(std::f64::consts::PI*x/4.0).cos()} else {0.0};
                *c=sinc(x)*window; norm+=*c;
            }
            for c in coeffs { *c/=norm; }
        }
        phases
    })
}
fn fir4_peak(history: &mut VecDeque<f64>, sample: f64) -> f64 {
    if history.is_empty() {
        history.resize(16, sample);
    } else {
        history.pop_front();
        history.push_back(sample);
    }
    let mut peak: f64 = 0.0;
    for coeffs in fir4_coeffs() {
        let y = history.iter().zip(coeffs).map(|(s,c)|s*c).sum::<f64>();
        peak = peak.max(y.abs());
    }
    peak
}

pub fn analyze_wav(path: &Path) -> Result<Value,String> {
    let mut f=File::open(path).map_err(|e|format!("cannot read {}: {e}",path.display()))?;
    let file_len=f.metadata().map_err(|e|format!("cannot read {}: {e}",path.display()))?.len();
    let mut head=[0u8;12]; f.read_exact(&mut head).map_err(|_|"not a WAV file")?;
    if &head[..4]!=b"RIFF" || &head[8..]!=b"WAVE" { return Err("not a WAV file".into()); }
    let riff_end=8u64+u32(&head[4..8]) as u64;
    if riff_end<12 || riff_end>file_len { return Err("truncated WAV RIFF chunk".into()); }
    let mut pos=12u64; let mut fmt=None; let mut data=None;
    while pos<riff_end {
        if riff_end-pos<8 { return Err("truncated WAV chunk header".into()); }
        f.seek(SeekFrom::Start(pos)).map_err(|e|e.to_string())?; let mut ch=[0u8;8]; f.read_exact(&mut ch).map_err(|_|"truncated WAV chunk header")?;
        let size=u32(&ch[4..]) as u64; let body=pos+8; let end=body.checked_add(size).ok_or("invalid WAV chunk size")?;
        let padded=end.checked_add(size%2).ok_or("invalid WAV chunk size")?;
        if padded>riff_end { return Err("truncated WAV chunk".into()); }
        if &ch[..4]==b"fmt " {
            if size<16 { return Err("truncated WAV fmt chunk".into()); }
            let mut b=[0u8;16]; f.read_exact(&mut b).map_err(|_|"truncated WAV fmt chunk")?;
            fmt=Some((u16(&b),u16(&b[2..]),u32(&b[4..]),u32(&b[8..]),u16(&b[12..]),u16(&b[14..])));
        } else if &ch[..4]==b"data" && data.is_none() { data=Some((body,size)); }
        pos=padded;
    }
    let (format,channels,rate,byte_rate,align,bits)=fmt.ok_or("WAV missing fmt/data")?;
    let (data_pos,data_len)=data.ok_or("WAV missing fmt/data")?;
    if format!=1 || bits!=16 { return Err("only PCM16 WAV supported".into()); }
    if channels!=1 && channels!=2 { return Err("only mono or stereo WAV supported".into()); }
    if rate==0 { return Err("invalid WAV sample rate".into()); }
    let expected_align=channels.checked_mul(2).ok_or("invalid WAV block alignment")?;
    if align!=expected_align || byte_rate!=rate.checked_mul(align as u32).ok_or("invalid WAV byte rate")? { return Err("invalid WAV block alignment or byte rate".into()); }
    if data_len%align as u64!=0 { return Err("WAV data is not aligned to complete frames".into()); }
    let frames=data_len/align as u64;
    let mut peak=0f64; let mut sum_sq=0f64; let mut dc=[0f64;2]; let mut clipped=0u64; let mut quiet=0u64;
    let mut corr=[0f64;3]; let mut filters:Vec<(Biquad,Biquad)>= (0..channels).map(|_|(Biquad::high_shelf(rate as f64),Biquad::high_pass(rate as f64))).collect();
    let window=((rate as u64*2)/5).max(1) as usize; let hop=((rate as u64)/10).max(1); let mut win_energy=vec![0.0f64;channels as usize]; let mut energy_ring=std::collections::VecDeque::with_capacity(window); let mut ring_sum=0.0; let mut energies:Vec<f64>=Vec::new();
    // FIR reconstruction is still an estimate (finite window and 4x phase grid).
    let mut tp_history: Vec<VecDeque<f64>> = (0..channels).map(|_|VecDeque::with_capacity(16)).collect();
    let mut last=[0.0;2]; let mut true_peak=0f64;
    let mut buf=vec![0u8;BLOCK_BYTES + (align as usize)]; let mut carry=0usize; let mut done=0u64;
    f.seek(SeekFrom::Start(data_pos)).map_err(|e|e.to_string())?;
    while done<frames {
        let remaining=((frames-done)*align as u64) as usize; let cap=BLOCK_BYTES.min(remaining).max(1);
        let n=f.read(&mut buf[carry..carry+cap]).map_err(|e|format!("cannot read WAV data: {e}"))?;
        if n==0 { return Err("truncated WAV data".into()); }
        let total=carry+n; let usable=total-(total%align as usize);
        for frame in buf[..usable].chunks_exact(align as usize) {
            let mut x=[0f64;2];
            for c in 0..channels as usize { let raw=i16::from_le_bytes([frame[2*c],frame[2*c+1]]); x[c]=raw as f64/32768.0; }
            let mono=(x[0]+if channels==2{x[1]}else{0.0})/(channels as f64);
            let _=mono;
            for c in 0..channels as usize {
                let a=x[c].abs(); peak=peak.max(a); sum_sq+=x[c]*x[c]; dc[c]+=x[c]; if raw_clipped(frame,c){clipped+=1}; if a<0.001 {quiet+=1;}
                true_peak=true_peak.max(fir4_peak(&mut tp_history[c],x[c]));
                last[c]=x[c];
                let shelf=filters[c].0.process(x[c]);
                let y=filters[c].1.process(shelf); win_energy[c]+=y*y;
            }
            if channels==2 { corr[0]+=x[0]*x[0];corr[1]+=x[1]*x[1];corr[2]+=x[0]*x[1]; }
            let frame_energy=win_energy.iter().sum::<f64>(); win_energy.fill(0.0);
            energy_ring.push_back(frame_energy); ring_sum+=frame_energy;
            if energy_ring.len()>window { ring_sum-=energy_ring.pop_front().unwrap(); }
            done+=1;
            if energy_ring.len()==window && (done-window as u64)%hop==0 { energies.push(ring_sum/window as f64); }
        }
        carry=total-usable; buf.copy_within(usable..total,0);
    }
    if done!=frames { return Err("truncated WAV data".into()); }
    for c in 0..channels as usize {
        for _ in 0..8 { true_peak=true_peak.max(fir4_peak(&mut tp_history[c],last[c])); }
    }
    if energies.is_empty() && !energy_ring.is_empty() { energies.push(ring_sum/energy_ring.len() as f64); }
    let n=frames*channels as u64; let rms=(sum_sq/n.max(1) as f64).sqrt();
    // BS.1770 absolute gate (-70 LUFS), then relative gate (-10 LU); short files use one available block.
    let lufs=integrated_loudness(&energies);
    let corr_value=if channels==2 && corr[0]>0.0 && corr[1]>0.0 {Some((corr[2]/(corr[0]*corr[1]).sqrt()).clamp(-1.0,1.0))}else{None};
    let file=std::fs::canonicalize(path).map(|p|p.display().to_string()).unwrap_or_else(|_|path.display().to_string());
    Ok(json!({"file":file,"channels":channels,"sampleRate":rate,"frames":frames,"durationSec":round_to(frames as f64/rate as f64,3),
        "peak":round_to(peak,4),"peakDb":db(peak),"rms":round_to(rms,4),"rmsDb":db(rms),"silentPct":round_to(quiet as f64/n.max(1) as f64*100.0,1),
        "integratedLoudnessLufs":lufs.map(|v|round_to(v,2)),"loudnessStandard":"ITU-R BS.1770-4; K-weighted; 400 ms blocks/100 ms hop; -70 LUFS absolute and -10 LU relative gates",
        "truePeak":round_to(true_peak,4),"truePeakDb":db(true_peak),"truePeakMethod":"estimated 4x, 16-tap Blackman-windowed-sinc polyphase FIR; finite-length estimate, not a standards-certified meter",
        "clippedSamples":clipped,"clippingPct":round_to(clipped as f64/n.max(1) as f64*100.0,3),"dcOffset":round_to(dc[0]/frames.max(1) as f64,6),
        "crestFactorDb":if rms>0.0{Some(round_to(20.0*(peak/rms).log10(),2))}else{None},"stereoCorrelation":corr_value,
        "analysisNotes":["PCM16 sample metrics are exact for decoded samples; true peak is an estimate.","Stereo loudness uses equal channel weights; surround layouts are rejected."]}))
}
fn raw_clipped(frame:&[u8],c:usize)->bool { let s=i16::from_le_bytes([frame[2*c],frame[2*c+1]]); s==i16::MIN || s==i16::MAX }
fn db(v:f64)->Option<f64>{if v>0.0{Some(round_to(20.0*v.log10(),2))}else{None}}
fn integrated_loudness(e:&[f64])->Option<f64>{
    let to_lufs=|energy:f64| -0.691+10.0*energy.log10();
    let absolute:Vec<f64>=e.iter().copied().filter(|x|*x>0.0 && to_lufs(*x)>-70.0).collect(); if absolute.is_empty(){return None;}
    let mean=absolute.iter().sum::<f64>()/absolute.len() as f64; let gate=to_lufs(mean)-10.0;
    let kept:Vec<f64>=absolute.into_iter().filter(|x|to_lufs(*x)>gate).collect();
    Some(to_lufs(kept.iter().sum::<f64>()/kept.len() as f64))
}

#[cfg(test)]
mod tests {
 use super::*; use std::io::Write; use std::sync::atomic::{AtomicU64,Ordering};
 static C:AtomicU64=AtomicU64::new(0);
 fn wav(ch:u16,samples:&[i16])->Vec<u8>{let d=samples.len()*2;let mut b=Vec::new();b.extend_from_slice(b"RIFF");b.extend_from_slice(&((36+d) as u32).to_le_bytes());b.extend_from_slice(b"WAVEfmt ");b.extend_from_slice(&16u32.to_le_bytes());b.extend_from_slice(&1u16.to_le_bytes());b.extend_from_slice(&ch.to_le_bytes());b.extend_from_slice(&48000u32.to_le_bytes());b.extend_from_slice(&(48000u32*ch as u32*2).to_le_bytes());b.extend_from_slice(&(ch*2).to_le_bytes());b.extend_from_slice(&16u16.to_le_bytes());b.extend_from_slice(b"data");b.extend_from_slice(&(d as u32).to_le_bytes());for x in samples{b.extend_from_slice(&x.to_le_bytes());}b}
 fn analyze(b:&[u8])->Result<Value,String>{let p=std::env::temp_dir().join(format!("hemiola-analyze-{}-{}.wav",std::process::id(),C.fetch_add(1,Ordering::Relaxed)));let mut f=File::create(&p).unwrap();f.write_all(b).unwrap();drop(f);let r=analyze_wav(&p);let _=std::fs::remove_file(p);r}
 #[test] fn numeric_mono_preserves_v1(){let v=analyze(&wav(1,&[0,16384,-16384,0])).unwrap();assert_eq!(v["peak"],0.5);assert_eq!(v["rms"],0.3536);assert_eq!(v["silentPct"],50.0);assert!(v["integratedLoudnessLufs"].is_number());}
 #[test] fn silence_metrics_are_null_or_zero(){let v=analyze(&wav(1,&[0;48000])).unwrap();assert!(v["rmsDb"].is_null());assert!(v["integratedLoudnessLufs"].is_null());assert_eq!(v["truePeak"],0.0);assert_eq!(v["clippedSamples"],0);}
 #[test] fn stereo_correlation_and_clipping(){let v=analyze(&wav(2,&[32767,32767,0,0])).unwrap();assert_eq!(v["stereoCorrelation"],1.0);assert_eq!(v["clippedSamples"],2);}
 #[test] fn fir_true_peak_detects_inter_sample_overshoot(){
     let samples=[0i16,32767,32767,0];
     let mut history=VecDeque::new(); let mut peak=0.0f64;
     for s in samples { peak=peak.max(fir4_peak(&mut history,s as f64/32768.0)); }
     for _ in 0..8 { peak=peak.max(fir4_peak(&mut history,0.0)); }
     assert!(peak>1.20 && peak<1.27, "expected FIR overshoot near 1.25, got {peak}");
 }
 #[test] fn rejects_partial_frame_and_truncated_riff(){let mut b=wav(2,&[1]);b.pop();assert!(analyze(&b).unwrap_err().contains("truncated WAV"));let mut b=wav(1,&[1]);b[4..8].copy_from_slice(&999u32.to_le_bytes());assert!(analyze(&b).is_err());}
}

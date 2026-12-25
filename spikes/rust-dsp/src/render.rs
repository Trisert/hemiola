use crate::hmp2::{Event, Project};

fn preset(e: &Event, p: &Project) -> u16 {
    if e.override_preset == 0xffff { p.channels[e.channel].preset } else { e.override_preset }
}

pub fn render(p: &Project, stem: i32, out: &mut [f32]) -> Result<(), String> {
    if out.len() != p.frames as usize * 2 { return Err("output Rust deve essere stereo con 2*frames float".into()); }
    if stem < -1 || stem >= p.channels.len() as i32 { return Err("stem fuori range".into()); }
    for c in &p.channels {
        // Sends and insert saturation are explicitly outside this experiment.
        // Non-zero send values are rejected by Project::parse before this point.
        if c.flags & (1<<3) != 0 { return Err("unsupported: saturazione insert".into()); }
    }
    let frames=p.frames as usize;
    out.fill(0.0);
    let mut delay_l=vec![0.0f32; (p.fx.delay_ms*48.0).round().max(1.0) as usize];
    let mut delay_r=vec![0.0f32; delay_l.len()];
    let mut delay_pos=0usize;
    let mut phases=vec![0.0f64;p.events.len()];
    let mut pluck_env=vec![0.0f32;p.events.len()];
    let mut lp=[0.0f32;16];
    for frame in 0..frames {
        let mut left=0.0f32; let mut right=0.0f32;
        for (ei,e) in p.events.iter().enumerate() {
            if stem>=0 && e.channel!=stem as usize {continue}
            let ch=&p.channels[e.channel];
            if ch.flags&1!=0 {continue}
            let start=e.start as usize;
            let end=(start.saturating_add(e.length as usize)).min(frames);
            if frame<start||frame>=end {continue}
            let pr=preset(e,p);
            let freq=if e.freq>0.0{e.freq}else{110.0};
            let t=(frame-start) as f32/48_000.0;
            let env=(1.0-t/(e.length as f32/48_000.0).max(1.0/48_000.0)).clamp(0.0,1.0);
            let sample=if pr<=3 {
                let base=2.0*std::f64::consts::PI*freq as f64/48_000.0;
                let mod_ratio=if pr==0{2.0}else if pr==1{3.0}else if pr==2{1.5}else{4.0};
                let modulator=(phases[ei]*mod_ratio).sin()*if pr==3{4.0}else{2.2};
                let y=(phases[ei]+modulator).sin() as f32 * env;
                phases[ei]=(phases[ei]+base).rem_euclid(2.0*std::f64::consts::PI);
                y
            } else {
                let attack: f32=(1.0f32/(0.003f32*48_000.0f32)).min(1.0);
                pluck_env[ei]=(pluck_env[ei]+attack).min(1.0);
                let decay: f32=(-6.91f32/(0.18f32*48_000.0f32)).exp();
                pluck_env[ei]*=decay;
                let y=(phases[ei].sin() as f32)*pluck_env[ei];
                phases[ei]=(phases[ei]+2.0*std::f64::consts::PI*freq as f64/48_000.0).rem_euclid(2.0*std::f64::consts::PI);
                y
            } * e.gain * ch.gain;
            let cutoff=if ch.cutoff==0.0{20_000.0}else{ch.cutoff};
            let alpha=(1.0-(-2.0*std::f32::consts::PI*cutoff.min(20_000.0)/48_000.0).exp()).clamp(0.0,1.0);
            lp[e.channel]+=alpha*(sample-lp[e.channel]);
            let angle=(ch.pan+1.0)*std::f32::consts::FRAC_PI_4;
            left+=lp[e.channel]*angle.cos();
            right+=lp[e.channel]*angle.sin();
        }
        let dl=delay_l[delay_pos];let dr=delay_r[delay_pos];
        delay_l[delay_pos]=left+dr*p.fx.feedback;delay_r[delay_pos]=right+dl*p.fx.feedback;
        delay_pos=(delay_pos+1)%delay_l.len();
        let mut l=(left+dl*p.fx.delay_return)*p.fx.master_gain;
        let mut r=(right+dr*p.fx.delay_return)*p.fx.master_gain;
        let limiter=|x:f32| { let y=x/(1.0+0.35*x.abs()); y.clamp(-p.fx.ceiling,p.fx.ceiling) };
        l=limiter(l);r=limiter(r);
        if p.flags&1!=0 {let fade=((frames.saturating_sub(1+frame)) as f32/480.0).clamp(0.0,1.0);l*=fade;r*=fade;}
        out[frame*2]=l;out[frame*2+1]=r;
    }
    Ok(())
}

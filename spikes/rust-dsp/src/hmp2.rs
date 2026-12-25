#[derive(Clone, Debug)]
pub struct Channel { pub preset: u16, pub flags: u16, pub gain: f32, pub pan: f32, pub cutoff: f32 }
#[derive(Clone, Debug)]
pub struct Event { pub start: u32, pub length: u32, pub freq: f32, pub gain: f32, pub channel: usize, pub override_preset: u16 }
#[derive(Clone, Debug)]
pub struct Fx { pub delay_ms: f32, pub feedback: f32, pub delay_return: f32, pub master_gain: f32, pub ceiling: f32 }
#[derive(Clone, Debug)]
pub struct Project { pub flags: u16, pub frames: u32, pub channels: Vec<Channel>, pub events: Vec<Event>, pub fx: Fx }

fn u16at(b:&[u8],o:usize)->u16{u16::from_le_bytes(b[o..o+2].try_into().unwrap())}
fn u32at(b:&[u8],o:usize)->u32{u32::from_le_bytes(b[o..o+4].try_into().unwrap())}
fn f32at(b:&[u8],o:usize)->f32{f32::from_le_bytes(b[o..o+4].try_into().unwrap())}
fn bad(code:u8, what:&str)->String{format!("HMP2 errore {code}: {what}")}
impl Project {
 pub fn parse(b:&[u8])->Result<Self,String>{
  if b.len()<32{return Err(bad(2,"header troncato"))}
  if &b[0..4]!=b"HMP2"||u16at(b,4)!=1{return Err(bad(2,"magic/versione"))}
  let flags=u16at(b,6); if flags&!3!=0{return Err(bad(8,"flags"))}
  if flags&2==0{return Err("unsupported: compressore master Blood non bypassato; impostare flag bit1 per il confronto ridotto".into())}
  let total=u32at(b,8) as usize; let frames=u32at(b,12); let sr=u32at(b,16); let nc=u16at(b,20) as usize; let ev=u32at(b,24) as usize; let au=u32at(b,28) as usize;
  if total!=b.len()||total%8!=0{return Err(bad(2,"total_bytes/padding"))}
  if sr!=48_000{return Err(bad(3,"sample rate diverso da 48000"))}
  if !(1..=28_800_000).contains(&frames)||!(1..=16).contains(&nc)||ev>65_536||au>65_536{return Err(bad(4,"limiti"))}
  if u16at(b,22)!=0{return Err(bad(7,"reserved header non zero"))}
  let expected=32usize.checked_add(64*nc).and_then(|x|x.checked_add(64)).and_then(|x|x.checked_add(32*ev)).and_then(|x|x.checked_add(16*au)).ok_or_else(||bad(2,"overflow dimensioni"))?;
  if expected!=b.len(){return Err(bad(2,"dimensione sezioni"))}
  let mut channels=Vec::new();
  for i in 0..nc {let o=32+64*i;let preset=u16at(b,o);let cf=u16at(b,o+2);let gain=f32at(b,o+4);let pan=f32at(b,o+8);let cutoff=f32at(b,o+28);
   if preset>15||cf&!15!=0{return Err(bad(7,"preset/flag canale"))}
   if cf&2!=0{return Err("unsupported: solo flag canale".into())}
   if !gain.is_finite()||!(0.0..=2.0).contains(&gain)||!pan.is_finite()||!(-1.0..=1.0).contains(&pan)||!cutoff.is_finite()||(cutoff!=0.0&&!(20.0..=20_000.0).contains(&cutoff)){return Err(bad(7,"parametri canale fuori range"))}
   if (52..64).step_by(4).any(|x|f32at(b,o+x)!=0.0){return Err(bad(7,"reserved canale"))}
   if [36,40,44].iter().any(|x|f32at(b,o+*x)!=0.0){return Err("unsupported: reverb/chorus send non zero".into())}
   if cf&4!=0{return Err("unsupported: filtro insert flag HMP2 non implementato; disponibile solo cutoff LP sperimentale".into())}
   if au>0{return Err("unsupported: automazioni HMP2 non implementate nello spike Rust".into())}
   channels.push(Channel{preset,flags:cf,gain,pan,cutoff});
  }
  let fo=32+64*nc;let fx=Fx{delay_ms:f32at(b,fo+16),feedback:f32at(b,fo+20),delay_return:f32at(b,fo+24),master_gain:f32at(b,fo+48),ceiling:f32at(b,fo+60)};
  if f32at(b,fo+28)!=0.0{return Err(bad(7,"reserved FX"))}
  if !fx.delay_ms.is_finite()||!(20.0..=1300.0).contains(&fx.delay_ms)||!fx.feedback.is_finite()||!(0.0..=0.82).contains(&fx.feedback)||!fx.delay_return.is_finite()||!(0.0..=1.5).contains(&fx.delay_return)||!fx.master_gain.is_finite()||!(0.0..=2.0).contains(&fx.master_gain)||!fx.ceiling.is_finite()||!(0.5..=0.98).contains(&fx.ceiling){return Err(bad(7,"FX fuori range"))}
  for i in 0..16 {let x=f32at(b,fo+i*4);if !x.is_finite(){return Err(bad(7,"FX non finito"))}}
  let mut events=Vec::new();let eo=fo+64;let mut prev=0;
  for i in 0..ev {let o=eo+32*i;let start=u32at(b,o);let length=u32at(b,o+4);let freq=f32at(b,o+8);let gain=f32at(b,o+12);let ch=u16at(b,o+16) as usize;let ov=u16at(b,o+18);
   if start>=frames||length==0||!freq.is_finite()||freq<0.0||!gain.is_finite()||!(0.0..=1.25).contains(&gain)||ch>=nc||(ov!=0xffff&&ov>15){return Err(bad(7,"evento fuori range"))}
   if i>0&&start<prev{return Err(bad(6,"eventi non ordinati"))} prev=start;
   if (24..32).any(|x|b[o+x]!=0){return Err(bad(7,"reserved evento"))}
   events.push(Event{start,length,freq,gain,channel:ch,override_preset:ov});
  }
  if b[eo+32*ev..].iter().any(|x|*x!=0){return Err(bad(2,"padding finale non zero"))}
  for c in &channels {if !matches!(c.preset,0..=3|8..=9){return Err(format!("unsupported: preset {} (supportati FM 0..3, pluck 8..9)",c.preset));}}
  for e in &events {let p=if e.override_preset==0xffff{channels[e.channel].preset}else{e.override_preset};if !matches!(p,0..=3|8..=9){return Err(format!("unsupported: preset evento {p} (supportati FM 0..3, pluck 8..9)"));}}
  Ok(Self{flags,frames,channels,events,fx})
 }
}

#[cfg(test)]
mod tests {
 use super::*;
 fn silent_fixture()->Vec<u8>{
  let mut b=vec![0u8;32+64+64+32];
  b[0..4].copy_from_slice(b"HMP2");b[4..6].copy_from_slice(&1u16.to_le_bytes());
  b[6..8].copy_from_slice(&3u16.to_le_bytes());let total=b.len() as u32;b[8..12].copy_from_slice(&total.to_le_bytes());
  b[12..16].copy_from_slice(&64u32.to_le_bytes());b[16..20].copy_from_slice(&48_000u32.to_le_bytes());
  b[20..22].copy_from_slice(&1u16.to_le_bytes());b[24..28].copy_from_slice(&1u32.to_le_bytes());
  let c=32;b[c..c+2].copy_from_slice(&0u16.to_le_bytes());b[c+4..c+8].copy_from_slice(&1.0f32.to_le_bytes());
  b[c+28..c+32].copy_from_slice(&0.0f32.to_le_bytes());
  let fx=c+64;b[fx+16..fx+20].copy_from_slice(&20.0f32.to_le_bytes());b[fx+48..fx+52].copy_from_slice(&1.0f32.to_le_bytes());
  b[fx+52..fx+56].copy_from_slice(&(-12.0f32).to_le_bytes());b[fx+56..fx+60].copy_from_slice(&2.0f32.to_le_bytes());b[fx+60..fx+64].copy_from_slice(&0.98f32.to_le_bytes());
  let e=fx+64;b[e+4..e+8].copy_from_slice(&32u32.to_le_bytes());b[e+12..e+16].copy_from_slice(&0.0f32.to_le_bytes());
  b[e+18..e+20].copy_from_slice(&0xffffu16.to_le_bytes());b
 }
 #[test] fn parses_and_renders_silent_input(){let b=silent_fixture();let p=Project::parse(&b).unwrap();let mut out=vec![9.0;128];crate::render::render(&p,-1,&mut out).unwrap();assert!(out.iter().all(|x|*x==0.0));}
 #[test] fn rejects_truncated_header(){assert!(Project::parse(b"HMP2").unwrap_err().contains("errore 2"));}
 #[test] fn rejects_unsupported_automation(){let mut b=silent_fixture();b[28..32].copy_from_slice(&1u32.to_le_bytes());b.resize(b.len()+16,0);let n=b.len() as u32;b[8..12].copy_from_slice(&n.to_le_bytes());assert!(Project::parse(&b).unwrap_err().contains("unsupported"));}
}

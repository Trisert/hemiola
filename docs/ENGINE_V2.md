# Hemiola — Engine V2 (`HMP2`, Blood)

> **Stato implementazione:** il percorso nativo HMP2 v1 è disponibile via `hem pack` e `hem render`. Le sezioni seguenti descrivono anche obiettivi progettuali. Il renderer corrente usa blocchi di 128 frame, un pool globale di 64 voci, 16 preset, insert per canale, tre ritorni fissi, compressione e limiter. Le implementazioni di oscillatori, filtri, drum ed effetti possono differire dai dettagli proposti sotto. Le capacità effettive per progetto sono in `hem check`; `--strict` rifiuta i controlli ignorati. Per i test usare `HEM_BIN=$PWD/rust/target/release/hem HMP2_WASM=engine/engine.wasm node --test tests/hmp2-reference.mjs` e `HEM_BIN=$PWD/rust/target/release/hem node tests/rust-host.mjs` con Node 24 e dipendenze runtime installate. Lo spike Rust in `spikes/rust-dsp/` è separato dalla build distribuita.


Documento di design per il motore headless code-first. Riferimenti verificati: `engine/engine.blood` (v1),
`docs/ABI.md`, `engine/ABI.md`, `engine/package.blood`, `pkg/audio` (`FmVoice`, `PluckVoice`, `CinemaDrum`,
`ChipOsc`, `PolyBlepOsc`, `CytomicSvf`, `GlueCompressor`, `HouseholderFdnReverb`, `PingPongDelay`, `EnsembleChorus`).

## 0. Base e vincoli reali di Blood

- **v1 resta intatto**: `render_events(eventsBytes, outSamples, sr)` (mono, record 64 B, soft clip + fade 10 ms)
  continua a esistere con gli stessi byte e lo stesso comportamento. In `engine/package.blood` va solo aggiunto
  `render_project` a `ffi.symbols`.
- **Slice Blood = `(ptr, len in elementi)` con bounds check**; per `[f32]` il `len` è il numero di float,
  non di frame. Quindi l'export stereo riceve `outFloats = 2 * outFrames`; il wrapper host espone `outFrames`
  e passa `2*outFrames` al wasm. Non è un dettaglio aggirabile senza puntatori raw.
- **Niente `let mut`**, metodi come `Tipo.metodo`, campi privati, cloni impliciti sui tipi non `Copy`.
  Strutture `pkg/audio` con `Vec` (`PluckVoice`, `HouseholderFdnReverb`, `PingPongDelay`, `EnsembleChorus`)
  non sono `Copy` e allocano in `.new()`: vanno create **una volta per chiamata** e usate come locali
  mutabili, mai copiate (`let v = pool[i]` copierebbe/clonerebbe; usare `pool[i].step()` o `Vec` con indice).
- **Niente variabili globali**: tutto lo stato è locale a `render_project`; nessuna persistenza tra chiamate.
- **Determinismo**: nel loop campione usare solo `pkg/audio` (`fast_sin01`, `fast_exp`, `fast_exp2`, `tanh7`,
  `fast_svf_g`, `hermite4`) e aritmetica IEEE; mai `std.f32.sin/exp/log/pow` o `f64` libm. `PluckVoice.trigger`
  usa ancora `std.f64.sin/floor` una volta per nota: accettabile (v1 parità già ≤1 LSB), ma monitorato nei test.

## 1. Formato HMP2 (little-endian, sezioni a offset calcolato)

Nessuna tabella di offset: ordine e dimensioni sono fissi, ogni sezione è allineata a 8 B (tutte le
dimensioni sono multiple di 8). Lunghezza totale = `align8(fine)`; padding a zero. Header a 0, poi:
`32 + 64*C` channel, `+64` fx, `+32*E` event, `+16*A` automazione.

**Header 32 B** (off: tipo/valore)
| off | tipo | campo | vincolo |
|---|---|---|---|
| 0 | u32 | magic | byte `HMP2` (`48 4D 50 32`) |
| 4 | u16 | version | `1` (versione del formato HMP2) |
| 6 | u16 | flags | bit0 fade 10 ms, bit1 bypass master comp; altri bit 0 |
| 8 | u32 | total_bytes | == `bufLen`, multiplo di 8 |
| 12 | u32 | frames | frame stereo d'uscita, `1..28_800_000` |
| 16 | u32 | sample_rate | deve essere `48000` (fisso come v1) |
| 20 | u16 | channel_count | `1..16` |
| 22 | u16 | reserved | `0` |
| 24 | u32 | event_count | `0..65536` |
| 28 | u32 | auto_count | `0..65536` |

**Channel 64 B × C** — `0 preset u16 (0..15)`, `2 flags u16` (bit0 mute, bit1 solo, bit2 filtro insert
attivo, bit3 saturazione insert), `4 gain f32 (0..2)`, `8 pan f32 (-1..1, equal-power)`,
`12 brightness f32 (0..1)`, `16 space f32 (0..1)`, `20 punch f32 (0..1)`, `24 drive f32 (0..1)`,
`28 cutoff_hz f32` (0 = preset, altrimenti 20..20000), `32 resonance f32` (-1 = preset, 0..1 override),
`36 send_reverb f32`, `40 send_delay f32`, `44 send_chorus f32` (0..1 ciascuno),
`48 tune_semitones f32 (-24..24)`, `52..63 reserved f32 ×3 = 0`.

**FxConfig 64 B (unico blocco, 3 send fissi: reverb/delay/chorus; niente tabella bus arbitraria)**
`0 reverb_time f32 (0.2..8 s T60)`, `4 reverb_damp f32 (0..1)`, `8 reverb_predelay_ms f32 (0..150)`,
`12 reverb_return f32 (0..1.5)`, `16 delay_time_ms f32 (20..1300)`, `20 delay_feedback f32 (0..0.82)`,
`24 delay_return f32 (0..1.5)`, `28 reserved=0`, `32 chorus_rate f32 (0.05..8)`, `36 chorus_depth f32 (0..2)`,
`40 chorus_mix f32 (0..1)`, `44 chorus_return f32 (0..1.5)`, `48 master_gain f32 (0..2)`,
`52 comp_threshold_db f32 (-30..0)`, `56 comp_ratio f32 (1.2..12)`, `60 ceiling f32 (0.5..0.98)`.

**Event 32 B × E** (ordinati per `start_frame` non decrescente; errore 6 altrimenti)
`0 start_frame u32 (< frames)`, `4 length_frames u32 (>=1)`, `8 freq_hz f32` (0 = pitch default preset),
`12 gain f32 (0..1.25)`, `16 channel u16 (< C)`, `18 preset_override u16` (`0xFFFF` = preset canale,
altrimenti 0..15), `20 seed u32` (0 = hash deterministico di indice/start/channel), `24..31 reserved = 0`.

**Automation 16 B × A** (ordinati per `(target, param, frame)`; frame strettamente crescente per lane)
`0 frame u32`, `4 ramp_frames u32` (0 = step; altrimenti il valore in vigore al frame raggiunge `value` a
`frame+ramp_frames`, interpolazione dal valore precedente; destinazione troncata a `frames`),
`8 value f32`, `12 target u16` (`0xFFFF` master, altrimenti canale), `14 param u8`, `15 curve u8`.
`param`: 0 gain, 1 pan, 2 cutoff, 3 resonance, 4 brightness, 5 space, 6 punch, 7 drive, 8 send_reverb,
9 send_delay, 10 send_chorus, 11 master_gain, 12 reverb_return, 13 delay_return, 14 chorus_mix,
15 reverb_time, 16 delay_time, 17 delay_feedback, 18 chorus_depth. `curve`: 0 lineare, 1 esponenziale
(log2, per cutoff/tempi/freq), 2 step/hold.

**Codici di ritorno**: `0` ok; `1` argomenti/out non coerenti (`out.len() != 2*frames`);
`2` magic/versione/troncamento/total_bytes/padding non validi; `3` sample rate != 48000;
`4` limiti superati (C/E/A/frames); `5` stem fuori range; `6` eventi/automazione non ordinati;
`7` preset/param/curve/enum invalido o reserved non zero; `8` flags sconosciuti. Su errore l'output non è letto.

### Estensione HMP2 versione 2

Il packer conserva la versione 1 per progetti senza estensioni. Per la versione 2, `u16` a offset 4 vale 2, `u16` a 22 è il numero B di bus (0..16) e il campo FX a +28 è il cutoff del delay condiviso (0 = bypass, altrimenti 20..20000 Hz). Dopo l’ultima automazione aggiungere `32*C + 32*B` byte, inclusi in `total_bytes`.

- Estensione canale: +0 bus `u32`, +4 attack, +8 decay, +12 sustain, +16 release (−1 = default del preset, tempi 0..5 s, sustain 0..1), +20 delay 0..2 s, +24 feedback 0..0.9, +28 mix 0..1. Valori numerici `f32` salvo il bus. Il delay locale precede il pan e aggiunge il segnale ritardato al segnale diretto.
- Bus: +0 parent `u32`, +4 flags `u32` (bit 0 = compressore), +8 gain lineare 0..4, +12 balance −1..1, +16 soglia −60..0 dB, +20 ratio 1..20, +24 cutoff 0 oppure 20..20000 Hz, +28 drive 0..1. Parametri `f32` dopo i flag.
- `0xffffffff` indica il master. Ogni bus ha una sola uscita; gli ingressi possono essere multipli. Il piano ordina i figli prima dei genitori. Il decoder rifiuta riferimenti indietro, auto-riferimenti e indici fuori intervallo. Gli insert si applicano alla somma stereo del bus prima di gain e balance. I send condivisi ricevono i canali dopo il fader e prima dei bus. Gli stem attraversano i rispettivi bus e bypassano il compressore master.

## 2. API export e semantica stem

```blood
@export("render_project")
pub fn render_project(buf: [u8], mut out: [f32], sample_rate: u32, stem: i32) -> u32
```

Parametri wasm: `(bufPtr, bufBytes, outPtr, outFloats, sr, stem)`; `outFloats = 2 * outFrames`.
`stem = -1` → master completo: somma canali + ritorni FX + `master_gain` + `GlueCompressor` + limiter soft
(v1: `x/(1+0.35|x|)` clamp a `ceiling`) + fade lineare 10 ms su L/R. `stem = 0..C-1` → solo i voice di quel
canale (altri canali muti), stessi insert/pan/send, stessi 3 FX alimentati solo da quel canale, `master_gain`,
**senza** compressore master, poi limiter e fade. I 3 FX sono LTI con stato azzerato a inizio chiamata: la somma
degli stem ricostruisce il master pre-compressore (a meno della nonlinearità del limiter per-stem).
`render_events` v1 non cambia firma né codice.

## 3. Pipeline DSP block-based in Blood

Blocco `B = 128` frame (2.67 ms @ 48 kHz). Stato creato all'ingresso (una volta), poi solo loop su frame:

1. **Allocazioni**: buffer di blocco e pool su heap con `Vec` (evita stack grandi e `[T;N]` che richiede `Copy`):
   `ch_l/r`, `master_l/r`, `send[3][2][B]`, automazione, e pool voice. `PluckVoice` non è `Copy`: usare
   `audio.new_pluck_pool(24)` (o pool flat `Vec<f32>` equivalente) creato una volta; `Vec<FmVoice>`/array
   `[FmVoice; N]` è possibile perché `FmVoice` è `Copy`, ma evitare copie per-sample accedendo in place.
   Stima memoria 48 kHz/16 canali: FDN 8×8192+pre 2×8192+diff 4×512 ≈ 328 KiB, ping-pong 2×65536 ≈ 512 KiB,
   chorus 2×2048 ≈ 16 KiB, pluck 24×8 KiB ≈ 192 KiB, voice FM/VA/drum < 100 KiB → **~1.3 MiB**, liberata a fine
   chiamata; ~50 allocazioni solo in setup, **zero** nel loop a blocchi.
2. **Eventi**: cursore unico su eventi ordinati. Prima del blocco triggera gli eventi con `start_frame < b1`
   (se `start_frame < b0` entrano immediatamente); ogni voice tiene `start_frame`, `gate_frame = start+length`,
   `age`, `channel`, `preset`. Nel loop campione del canale: non suona prima di `start_frame`, chiama `release()`
   esattamente a `gate_frame` (per FM/VA; `PluckVoice` lascia decadere con cap `length + 2 s` e fade 5 ms;
   drum: decay fino a silenzio con cap per preset). Così inizio/fine dentro il blocco sono campione-accurati.
3. **Polifonia**: pool condivisi con tag canale/engine (`FM 64`, `VA 48`, `Pluck 24`, `drum 32`; cap per
   canale 8/8/6/8). A pool pieno si ruba il voice più vecchio dello stesso canale; in S2c fade di 32 campioni
   sul voice rubato. `PluckVoice`: non copiare mai il valore, chiamare `.trigger/.step` sull'elemento del Vec.
4. **Automazione**: valore a inizio/fine blocco per ogni lane attiva (cursori precalcolati in setup); gain/pan/
   send/macro interpolati per-frame, cutoff in log2 e coefficienti SVF ricalcolati ogni 16 frame (8 sub-step/blocco)
   con `CytomicSvf.set_params` (TPT stabile per costruzione, Q in 0.5..8). Sample rate fisso 48 kHz.
5. **Voce → canale**: per ogni canale attivo (skip se mute o senza voice): azzera `ch_l/r`; loop 128 frame con
   voice del canale (FM/VA mono→stereo, drum) sommati; poi insert: `CytomicSvf` L/R (LP/HP/BP da preset,
   cutoff base × brightness × automation), saturazione `tanh7` (drive), gain/pan equal-power per-frame;
   accumula in `master` e nei 3 `send` con `send_k * (0.3 + 1.4*space)` clampato.
   VA nuovo `VaVoice` `Copy` (~120 B): 2 `PolyBlepOsc` (saw/pulse/tri), sub sinusoidale -1/-2 oct, ADSR amp +
   ADSR filtro, **2 `CytomicSvf` in cascata** (24 dB/oct senza oversampling: stabile e molto più leggero di
   `Ladder2x`); `AnalogPolySynth` esistente non va usato (16 voice/istanza + `Vec`, troppo pesante per canale).
6. **FX di send (una volta per blocco)**: reverb `HouseholderFdnReverb.step` (8 linee, già deterministico),
   delay `PingPongDelay.step` (65536 f32 stereo), chorus `EnsembleChorus.step`; ritorni sommati al master con
   i rispettivi `*_return`. Se il benchmark S2b non tiene, fallback reverb 4-linee FDN locale (stessa interfaccia).
7. **Master**: `GlueCompressor` (Copy, zero-alloc: sidechain HPF 110 Hz, power-sum, `fast_log2/exp2`) con
   threshold/ratio da FxConfig, `mix = 1.0`, makeup 0; soft limiter v1 e clamp a `ceiling`; fade 10 ms
   (bit0). Niente lookahead: il compressore `pkg/audio` non ce l'ha; se S2c misura overshoot/click accettabili
   si aggiunge un ring di 64 campioni locale SOLO al master (costo trascurabile) oppure si documenta il limite.

## 4. Catalogo preset e macro (16 preset, 6 engine)

Canale: solo `preset + gain + pan + 4 macro + 3 send + cutoff/res override`; i ~15 parametri interni del
preset restano tabelle costanti in Blood (nessun parametro raw esposto). Macro (0.5 = neutro):
`brightness` → cutoff/op levels/mod index; `punch` → attacco/transiente e depth env filtro; `drive` →
ingresso saturatore insert + drive synth; `space` → moltiplicatore dei 3 send (base preset per send).
| id | preset | engine | note |
|---|---|---|---|
| 0–3 | bell / epiano / warm_pad / metallic | `FmVoice` + `FmPatch` | 4 alghe (`Stack4`, `TwoTwo`, `Additive4/TwoTwo`, `ThreeToOne`), ADSR custom; zero-alloc |
| 4–7 | sub_bass / acid_bass / lead / pad | nuovo `VaVoice` | saw/pulse/tri + sub + 2×`CytomicSvf`; acid = risonanza alta + env filtro |
| 8–9 | pluck / pluck_bass | `PluckVoice` | trigger con damping/pick/bright; durata → tail con cap |
| 10 | kick | `CinemaDrum` | trigger 49 Hz, 4 voice interne, tail 0.5 s |
| 11–15 | snare / clap / hat_closed / hat_open / rim | nuovi `DrumVoice` `Copy` | tone (sine/PolyBlep) + `ChipOsc.step_noise` (metallic per hat) + env/BPF/HPF; clap = 3 burst + tail |

I 4 FM usano `FmVoice.trigger_custom(patch, freq, vel, pan)`: `FmPatch` costruita per nota (piccola, Copy-like
senza heap) e `release()` a fine gate. I drum nuovi sono ~40 righe ciascuno, `Copy`, zero alloc.

## 5. Piano a slice e criteri di “fatto”

- **S2a — formato + scheletro (no esperimenti):** parser HMP2 con validazione completa e codici; export
  `render_project`; loop a blocchi; channel gain/pan/insert base; eventi con start/gate nel blocco; automazione
  gain/pan/cutoff; stem; master limiter+fade; 4 preset FM + pluck (riuso `FmVoice`/pool `PluckVoice`).
  *Done:* `blood check` pulito; fixture HMP2 invalide → codici attesi; v1 `test-wasm.mjs` e hash PCM v1
  invariati; fixture 8 s 4 canali: nativo vs wasm PCM16 ≤1 LSB, nessun NaN/infinito, picco ≤ ceiling, ultimo
  frame ~0; tempo 60 s (4 ch, ≤8 voice) misurato e riportato.
- **S2b — FX, synth, drum, automazione completa:** 3 bus send con `HouseholderFdnReverb`/`PingPongDelay`/
  `EnsembleChorus`; `VaVoice` + 4 preset VA; 5 drum nuovi + kick; tutti i target di automazione; stealing con
  fade; `GlueCompressor` master. *Done:* tutti i 16 preset producono audio finito/non silenzioso (test RMS/peak/
  centroide spettrale minimo per famiglia, nessuna lane fa NaN); test parità nativo/wasm ≤1 LSB su progetto
  che usa tutti i 16 preset + automazione + stem; stress 16 canali × polyphony piena senza trap/overflow;
  benchmark 60 s target **< 1 s** nativo release e **< 1 s** wasm (se wasm >1 s: prima ridurre pool/FDN a 4
  linee/skip send inattivi, riportare tempi reali — non dichiarare “fatto” senza misura).
- **S2c — hardening e integrazione:** layering/loudness dei preset, eventuale lookahead limiter 64 campioni,
  test di troncamento/fuzz su header/tabelle, test stem-somma ≈ master pre-compressore, regressione v1
  bit-exact, aggiornamento `docs/ABI.md`/`engine/ABI.md` e host Node/Rust (pack HMP2, wrapper outFrames→outFloats,
  export stem WAV, re-view `memory.buffer` dopo la chiamata). *Done:* suite completa verde, tempi documentati,
  ABI aggiornata.

## 6. Rischi concreti e mitigazioni

- **Sintassi/ownership Blood**: niente `let mut`, closure second-class, grandi struct per valore, `[T;N]` solo
  se `Copy`, prestiti mut. *Mitigazione:* prototipo minimo in S2a prima di scrivere 1500 righe; strutture piccole
  `Copy` per voice, `Vec` per pool non-Copy, accesso in place, niente copie di struct con `Vec`.
- **Parità nativo/wasm**: `sin/exp/pow` libm e contrazione FMA possono divergere; `PluckVoice.trigger` usa
  `std.f64.sin` (solo al trigger). *Mitigazione:* `fast_*` di `pkg/audio` in tutto il loop; test PCM16 ≤1 LSB
  per ogni slice; se Pluck supera 1 LSB, sostituire il tuning allpass con `fast_sin01`-based o ridurre a 16-bit
  dither deterministico (stesso PRNG su entrambi i target).
- **Prestazioni wasm**: FDN 8 linee e FM 2× oversampling sono i costi principali; bounds check Blood su ogni
  indice. *Mitigazione:* reverb/delay solo sui 3 send (non per canale), 128 frame/blocco, skip canali/voice
  inattivi, cutoff ogni 16 frame, pool piccoli, fallback FDN 4 linee; benchmark in ogni slice.
- **Memoria**: ~1.3–2 MiB per chiamata; in wasm `memory.grow` stacca i view JS del buffer. *Mitigazione:*
  l'host rilegge `new Float32Array(e.memory.buffer, ...)` dopo la chiamata; nessuna allocazione nel loop;
  limiti massimi su frames/canali/eventi in validazione (buffer max ≈ 3.1 MB).
- **Compatibilità**: non toccare le 264 righe di v1 né il record 64 B; un solo nuovo export; `ffi.symbols`
  aggiornato; wasm atteso ~100–250 KB (da monitorare); nessuna dipendenza/import nuovo.
- **Semplicità**: niente bus routing arbitrario né automazione per-campione dei coefficienti filtro né
  lookahead limiter nella prima stesura: sono le semplificazioni rispetto alla proposta agy, scelte per stare
  nei budget di CPU/memoria e nella sintassi Blood; restano estendibili in HMP2 v2 via flags/reserved.

### Optional PCM sample planes (DSP 2.3)

Header flag `0x04` on either HMP2 version appends a table of `channelCount` little-endian u32 absolute byte offsets after the standard sections, including any v2 extension. Zero means no sample. Nonzero entries point to contiguous mono float32 planes in channel order, exactly `frames` values per plane, starting immediately after the table. Zero-pad the final size to 8 bytes. At least one plane is required; the total is limited to 32 million finite samples in [-128,128]. Older decoders reject the flag. Rust resolves local sample zones and renders the planes during packing. Blood adds them to synth output before the channel mixer in both native and WASM builds. Non-sampled projects retain their old layout.

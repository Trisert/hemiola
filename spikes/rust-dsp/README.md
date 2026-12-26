# S7 — Rust DSP spike reversibile

Prototipo **isolato**: non è collegato a `hem`, non modifica il crate principale, non sostituisce Blood e non contiene il packer JS. Legge un file HMP2 esistente; il packer richiesto (`hem pack <file.js> -o <file.hmp2>`) è a carico dell'implementazione host e non fa parte dello spike. Entrambi i backend ricevono gli stessi byte HMP2.

## Stato e scope

Il parser controlla magic/versione, lunghezze, limiti, reserved, ordinamento eventi e range. Il renderer Rust sperimentale accetta preset FM 0–3 e pluck 8–9, canali stereo con gain/pan/cutoff LP, delay stereo e stem (`-1` master o indice canale). Il kernel è una **riduzione dimostrativa**, non un port timbrico di `pkg/audio`: FM sinusoidale modulata e inviluppo semplice; il pluck è una sinusoide decadente, non Karplus–Strong. Di conseguenza non si deve interpretare la tolleranza numerica come qualità audio o equivalenza dei timbri.

Rifiuta esplicitamente automazioni, preset non supportati, insert filtro HMP2, saturazione, solo, send reverb/chorus e progetti che non impostano il bypass del compressore master (flag bit 1). FX delay usa ritardo stereo ping-pong essenziale. Non implementa compressore master. Gli eventi con `gain=0` sono ammessi per test silenziosi. Nessun test genera un render sonoro o scrive/playback audio.

## Build e verifica senza audio

```sh
cd /home/hermes/hemiola/spikes/rust-dsp
PATH=/home/hermes/.cargo/bin:$PATH cargo test --offline
PATH=/home/hermes/.cargo/bin:$PATH cargo build --release --offline
./target/release/rust-dsp-spike validate /percorso/fixture-autorizzata.hmp2
```

Il benchmark richiede una `.so` Blood che esporti `render_project` secondo `docs/ENGINE_V2.md`, e un HMP2 appropriato ai limiti sopra:

```sh
./target/release/rust-dsp-spike bench progetto.hmp2 \
  --blood /percorso/libengine.so --stem -1 --warmup 5 --runs 30 \
  --rtol 0.001 --atol 0.00001
```

La CLI passa l'identico buffer a Rust e all'ABI `render_project(ptr,len,out,2*frames,48000,stem)`, controlla i codici di ritorno, misura solo la chiamata renderer (esclude parsing/allocazione output), alterna l'ordine dei backend e riporta mediana/p95, SHA-256 input, picco, finitezza e scarti assoluti/relativi con criterio `abs(a-b) <= atol + rtol*abs(b)`. Verifica il ceiling configurato e, se richiesto, il campione finale fade. Il confronto non termina con errore solo per campioni fuori tolleranza: stampa la misura per consentire valutazione; errori ABI o limiti non rispettati falliscono. Il backend Blood deve essere compilato separatamente; non si invoca `blood` né il binario Hemiola.

Per riproducibilità riportare hash HMP2, hash/versione della `.so`, commit/toolchain, CPU/OS, stem e opzioni. Warmup/runs predefiniti 5/30, limiti rispettivamente 10.000/100.000. Le latenze non sono soglie S2/S7 universali e i due kernel non hanno semantica equivalente: risultati prestazionali sono indicativi soltanto.

## Licenze

Il codice di questo spike è originale e usa solo la standard library Rust. Non copia `pkg/audio`, né dipende dal binario principale. La `.so` Blood resta un input esterno da usare secondo la sua licenza e distribuzione; lo spike non la ridistribuisce.


## Confronto sui dati di esempio

Dalla radice del repository, dopo aver compilato host e spike in release su Linux (con `sha256sum` disponibile):

```sh
RUNS=20 cargo run --locked --release --manifest-path rust/Cargo.toml --example bench-headless > benchmark.json
```

L'esempio Rust `rust/examples/bench-headless.rs` sostituisce lo script rimosso `tests/bench-headless.mjs` e accetta le stesse variabili d'ambiente (`HEM_BIN`, `BLOOD_LIB`, `SPIKE_BIN`, `RUNS`). Estrae dal piano di `examples/v2-headless.js` tre sottoinsiemi: FM, pluck, entrambi. Conserva eventi, frequenze, livelli e tempi. Rimuove automazioni, bus, override ADSR, filtri e send, disabilita il compressore e riduce il piano alla versione 1 comune. Il test esegue cinque passaggi di riscaldamento e alterna l’ordine dei motori. Mediana e p95 usano interpolazione lineare. I tempi includono l’inizializzazione interna e la validazione di Blood; il parser Rust è esterno alla misura. Le differenze di timbro, complessità delle voci e pipeline impediscono un confronto delle prestazioni dei soli linguaggi. Non viene esportato audio.


### Risultati Linux ARM64

[Misure e hash](benchmark-linux-arm64.json) (archivio della corsa originale eseguita prima della migrazione all'esempio Rust, con campo `host.node`) sul Neoverse N1 condiviso, 837.818 frame (17,45 s). Con 20 misure per caso, il prototipo ridotto Rust ha impiegato 421 ms per FM, 76 ms per pluck e 488 ms per entrambi (mediane). Blood ha impiegato rispettivamente 1.122, 569 e 1.315 ms. Su ciascun sottoinsieme oltre il 98% dei campioni è fuori tolleranza: i due motori producono segnali diversi. Questi risultati non dimostrano un vantaggio a parità di DSP. La misura separata del progetto completo in Blood (296 eventi, mixer e automazioni) ha dato una mediana di 2.268 ms su 10 render dopo 2 riscaldamenti, escludendo compilazione del sorgente e scrittura del WAV.

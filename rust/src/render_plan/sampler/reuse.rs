//! Bounded, process-local reuse on the serialized daemon thread. No file metadata shortcuts.
use super::*;
use blake3::Hash;
use std::{cell::RefCell, collections::VecDeque, sync::Arc};
pub(super) type Sample = (u32, Arc<Vec<f32>>, Hash);
type Plane = (Arc<super::Pages>, usize);
const MAX_PLANE_BYTES: usize = 128 << 20;
const MAX_SAMPLE_BYTES: usize = 32 << 20;
const MAX_SPECTRAL_BYTES: usize = 64 << 20;
const MAX_ITEMS: usize = 512;
const MAX_SPECTRAL_ITEMS: usize = 64;

struct Lru<T> {
    items: VecDeque<(Hash, T, usize)>,
    bytes: usize,
    limit: usize,
    max_items: usize,
}
impl<T: Clone> Lru<T> {
    fn new(limit: usize, max_items: usize) -> Self {
        Self {
            items: VecDeque::new(),
            bytes: 0,
            limit,
            max_items,
        }
    }
    fn get(&mut self, key: Hash) -> Option<T> {
        let idx = self.items.iter().position(|(k, _, _)| *k == key)?;
        let item = self.items.remove(idx)?;
        let out = item.1.clone();
        self.items.push_back(item);
        Some(out)
    }
    fn insert(&mut self, key: Hash, value: T, bytes: usize) {
        if bytes > self.limit {
            return;
        }
        if let Some(idx) = self.items.iter().position(|(k, _, _)| *k == key) {
            let (_, _, old_bytes) = self.items.remove(idx).unwrap();
            self.bytes -= old_bytes;
        }
        while self.bytes + bytes > self.limit || self.items.len() >= self.max_items {
            let (_, _, n) = self.items.pop_front().unwrap();
            self.bytes -= n;
        }
        self.bytes += bytes;
        self.items.push_back((key, value, bytes));
    }
}
#[derive(Default)]
struct SpectralStats {
    loads: usize,
    asset_hits: usize,
    reused: usize,
    built: usize,
    transforms: usize,
    transform_hits: usize,
    load_ns: u64,
    render_ns: u64,
}
struct Cache {
    planes: Lru<Plane>,
    samples: Lru<Sample>,
    spectral: Lru<Arc<Vec<f32>>>,
    hits: usize,
    misses: usize,
    decoded_hits: usize,
    spectral_stats: SpectralStats,
}
thread_local! {static CACHE:RefCell<Option<Cache>>=const{RefCell::new(None)};}
fn init_cache() -> Cache {
    Cache {
        planes: Lru::new(MAX_PLANE_BYTES, MAX_ITEMS),
        samples: Lru::new(MAX_SAMPLE_BYTES, MAX_ITEMS),
        spectral: Lru::new(MAX_SPECTRAL_BYTES, MAX_SPECTRAL_ITEMS),
        hits: 0,
        misses: 0,
        decoded_hits: 0,
        spectral_stats: SpectralStats::default(),
    }
}
pub(crate) fn ensure() {
    CACHE.with_borrow_mut(|c| {
        if c.is_none() {
            *c = Some(init_cache());
        }
    })
}
pub(crate) fn begin() {
    CACHE.with_borrow_mut(|c| {
        let c = c.get_or_insert_with(init_cache);
        c.hits = 0;
        c.misses = 0;
        c.decoded_hits = 0;
        c.spectral_stats = SpectralStats::default();
    })
}
#[cfg(test)]
pub(crate) fn clear() {
    CACHE.with_borrow_mut(|c| {
        *c = None;
    })
}
fn round3_ms(ns: u64) -> f64 {
    (ns as f64 / 1_000.0).round() / 1_000.0
}
pub(crate) fn stats() -> Option<Value> {
    CACHE.with_borrow(|c| {
        c.as_ref().map(|c| {
            let sp = &c.spectral_stats;
            serde_json::json!({
                "reused": c.hits,
                "built": c.misses,
                "decodedHits": c.decoded_hits,
                "residentBytes": c.planes.bytes + c.samples.bytes + c.spectral.bytes,
                "spectral": {
                    "loads": sp.loads,
                    "assetHits": sp.asset_hits,
                    "reused": sp.reused,
                    "built": sp.built,
                    "transforms": sp.transforms,
                    "transformHits": sp.transform_hits,
                    "loadMs": round3_ms(sp.load_ns),
                    "renderMs": round3_ms(sp.render_ns),
                    "residentBytes": c.spectral.bytes,
                }
            })
        })
    })
}
pub(super) fn record_spectral_load(elapsed_ns: u64) {
    CACHE.with_borrow_mut(|c| {
        if let Some(c) = c {
            c.spectral_stats.loads += 1;
            c.spectral_stats.load_ns = c.spectral_stats.load_ns.saturating_add(elapsed_ns);
        }
    })
}
pub(super) fn record_spectral_asset_hit() {
    CACHE.with_borrow_mut(|c| {
        if let Some(c) = c {
            c.spectral_stats.asset_hits += 1;
        }
    })
}
pub(super) fn record_spectral_plane(hit: bool) {
    CACHE.with_borrow_mut(|c| {
        if let Some(c) = c {
            if hit {
                c.spectral_stats.reused += 1;
            } else {
                c.spectral_stats.built += 1;
            }
        }
    })
}
pub(super) fn get_spectral_transform(key: Option<Hash>) -> Option<Arc<Vec<f32>>> {
    let k = key?;
    CACHE.with_borrow_mut(|c| {
        let c = c.as_mut()?;
        let hit = c.spectral.get(k);
        if hit.is_some() {
            c.spectral_stats.transform_hits += 1;
        }
        hit
    })
}
pub(super) fn put_spectral_transform(key: Option<Hash>, pcm: Arc<Vec<f32>>, elapsed_ns: u64) {
    CACHE.with_borrow_mut(|c| {
        if let Some(c) = c {
            c.spectral_stats.transforms += 1;
            c.spectral_stats.render_ns = c.spectral_stats.render_ns.saturating_add(elapsed_ns);
            if let Some(k) = key {
                let bytes = pcm.capacity() * std::mem::size_of::<f32>();
                c.spectral.insert(k, pcm, bytes);
            }
        }
    })
}
pub(super) fn spectral_transform_key(
    asset: Hash,
    canonical_spec: &[u8],
    len: usize,
    gain_bits: u32,
) -> Option<Hash> {
    if !CACHE.with_borrow(Option::is_some) {
        return None;
    }
    let mut h = blake3::Hasher::new();
    h.update(b"HSPC");
    h.update(asset.as_bytes());
    h.update(&(canonical_spec.len() as u64).to_le_bytes());
    h.update(canonical_spec);
    h.update(&(len as u64).to_le_bytes());
    h.update(&gain_bits.to_le_bytes());
    Some(h.finalize())
}
pub(super) fn sample(
    bytes: &[u8],
    embedded: bool,
    decode: impl FnOnce() -> Result<(u32, Vec<f32>), String>,
) -> Result<Sample, String> {
    let active = CACHE.with_borrow(Option::is_some);
    let key = if active {
        let mut h = blake3::Hasher::new();
        h.update(&[embedded as u8]);
        h.update(bytes);
        h.finalize()
    } else {
        Hash::from([0; 32])
    };
    if let Some(s) = CACHE.with_borrow_mut(|c| {
        let c = c.as_mut()?;
        let s = c.samples.get(key)?;
        c.decoded_hits += 1;
        Some(s)
    }) {
        return Ok(s);
    }
    let (sr, pcm) = decode()?;
    let size = pcm.capacity() * 4;
    let s = (sr, Arc::new(pcm), key);
    CACHE.with_borrow_mut(|c| {
        if let Some(c) = c {
            c.samples.insert(key, s.clone(), size)
        }
    });
    Ok(s)
}
pub(super) fn key(
    plan: &RenderPlan,
    i: usize,
    params: &Value,
    sampler: &Value,
    spectral_spec: Option<&[u8]>,
    assets: impl Iterator<Item = Hash>,
) -> Option<Hash> {
    if !CACHE.with_borrow(Option::is_some) {
        return None;
    }
    let mut h = blake3::Hasher::new();
    h.update(&plan.frames.to_le_bytes());
    // SFZ uses discrete MIDI velocities; WAV zones use continuous gain.
    h.update(&[params["sampler"].get("sfz").is_some() as u8]);
    h.update(&plan.channels[i].tune.to_le_bytes());
    let meta = if let Some(spec) = spectral_spec {
        serde_json::to_vec(&(spec, &params["expression"], &params["convolution"])).unwrap()
    } else {
        serde_json::to_vec(&(sampler, &params["expression"], &params["convolution"])).unwrap()
    };
    h.update(&(meta.len() as u64).to_le_bytes());
    h.update(&meta);
    for a in assets {
        h.update(a.as_bytes());
    }
    for e in plan.events.iter().filter(|e| e.channel as usize == i) {
        for x in [e.frame, e.length, e.freq.to_bits(), e.gain.to_bits()] {
            h.update(&x.to_le_bytes());
        }
    }
    Some(h.finalize())
}
pub(super) fn get(key: Option<Hash>) -> Option<Plane> {
    let k = key?;
    CACHE.with_borrow_mut(|c| {
        let c = c.as_mut()?;
        let hit = c.planes.get(k);
        if hit.is_some() {
            c.hits += 1
        } else {
            c.misses += 1
        }
        hit
    })
}
pub(super) fn put(key: Option<Hash>, pcm: &Arc<super::Pages>, work: usize) {
    if let Some(k) = key {
        CACHE.with_borrow_mut(|c| {
            if let Some(c) = c {
                c.planes.insert(
                    k,
                    (pcm.clone(), work),
                    pcm.size() * 4 + std::mem::size_of_val(pcm.0.as_slice()),
                )
            }
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn least_recently_used() {
        let mut c = Lru::new(8, 512);
        let k = |n| Hash::from([n; 32]);
        c.insert(k(1), 1, 4);
        c.insert(k(2), 2, 4);
        assert_eq!(c.get(k(1)), Some(1));
        c.insert(k(3), 3, 4);
        assert!(c.get(k(2)).is_none());
        assert_eq!(c.bytes, 8);
    }
    #[test]
    fn insert_deduplicates_key_and_tracks_exact_bytes() {
        let mut c = Lru::new(8, 512);
        let k = |n| Hash::from([n; 32]);
        c.insert(k(1), 10, 4);
        c.insert(k(1), 20, 4);
        assert_eq!(c.items.len(), 1);
        assert_eq!(c.bytes, 4);
        assert_eq!(c.get(k(1)), Some(20));
        c.insert(k(2), 30, 4);
        assert_eq!(c.bytes, 8);
        assert!(c.get(k(1)).is_some());
        assert!(c.get(k(2)).is_some());
    }
    #[test]
    fn spectral_transform_cache_bounded_and_resets_stats_only() {
        clear();
        begin();
        let asset = Hash::from([7; 32]);
        let k1 = spectral_transform_key(asset, &[1], 4, 1.0f32.to_bits()).unwrap();
        let k2 = spectral_transform_key(asset, &[1], 4, 0.5f32.to_bits()).unwrap();
        assert_ne!(k1, k2);
        let pcm = Arc::new(vec![0.25, -0.25, 0.5, -0.5]);
        put_spectral_transform(Some(k1), pcm.clone(), 1_500);
        assert_eq!(get_spectral_transform(Some(k1)).unwrap().as_ref(), pcm.as_ref());
        assert!(get_spectral_transform(Some(k2)).is_none());
        let st = stats().unwrap();
        assert_eq!(st["spectral"]["transforms"], 1);
        assert_eq!(st["spectral"]["transformHits"], 1);
        assert_eq!(st["spectral"]["residentBytes"], 16);
        assert_eq!(st["residentBytes"], 16);
        // begin() resets per-request counters while keeping bounded LRU resident.
        begin();
        assert_eq!(get_spectral_transform(Some(k1)).unwrap().as_ref(), pcm.as_ref());
        let st2 = stats().unwrap();
        assert_eq!(st2["spectral"]["transforms"], 0);
        assert_eq!(st2["spectral"]["transformHits"], 1);
        assert_eq!(st2["spectral"]["residentBytes"], 16);
        // Item count cap strictly enforced.
        let mut cap = Lru::new(1024, 2);
        cap.insert(Hash::from([1; 32]), 1, 4);
        cap.insert(Hash::from([2; 32]), 2, 4);
        cap.insert(Hash::from([3; 32]), 3, 4);
        assert_eq!(cap.items.len(), 2);
        assert_eq!(cap.bytes, 8);
        assert!(cap.get(Hash::from([1; 32])).is_none());
        clear();
    }
    #[test]
    fn same_length_new_content() {
        clear();
        begin();
        let a = sample(b"aa", false, || Ok((48000, vec![1.]))).unwrap();
        let b = sample(b"ab", false, || Ok((48000, vec![2.]))).unwrap();
        assert_ne!(a.2, b.2);
        assert_eq!(sample(b"aa", false, || panic!()).unwrap().1, a.1);
        clear();
    }
}

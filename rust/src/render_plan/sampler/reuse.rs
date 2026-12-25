//! Bounded, process-local reuse on the serialized daemon thread. No file metadata shortcuts.
use super::*;
use blake3::Hash;
use std::{cell::RefCell, collections::VecDeque, sync::Arc};
pub(super) type Sample = (u32, Arc<Vec<f32>>, Hash);
type Plane = (Arc<super::Pages>, usize);
struct Lru<T> {
    items: VecDeque<(Hash, T, usize)>,
    bytes: usize,
    limit: usize,
}
impl<T: Clone> Lru<T> {
    fn new(limit: usize) -> Self {
        Self {
            items: VecDeque::new(),
            bytes: 0,
            limit,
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
        while self.bytes + bytes > self.limit || self.items.len() >= 512 {
            let (_, _, n) = self.items.pop_front().unwrap();
            self.bytes -= n;
        }
        self.bytes += bytes;
        self.items.push_back((key, value, bytes));
    }
}
struct Cache {
    planes: Lru<Plane>,
    samples: Lru<Sample>,
    hits: usize,
    misses: usize,
    decoded_hits: usize,
}
thread_local! {static CACHE:RefCell<Option<Cache>>=const{RefCell::new(None)};}
pub(crate) fn begin() {
    CACHE.with_borrow_mut(|c| {
        let c = c.get_or_insert_with(|| Cache {
            planes: Lru::new(128 << 20),
            samples: Lru::new(32 << 20),
            hits: 0,
            misses: 0,
            decoded_hits: 0,
        });
        c.hits = 0;
        c.misses = 0;
        c.decoded_hits = 0;
    })
}
pub(crate) fn stats() -> Option<Value> {
    CACHE.with_borrow(|c|c.as_ref().map(|c|serde_json::json!({"reused":c.hits,"built":c.misses,"decodedHits":c.decoded_hits,"residentBytes":c.planes.bytes+c.samples.bytes})))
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
    let meta =
        serde_json::to_vec(&(sampler, &params["expression"], &params["convolution"])).unwrap();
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
        let mut c = Lru::new(8);
        let k = |n| Hash::from([n; 32]);
        c.insert(k(1), 1, 4);
        c.insert(k(2), 2, 4);
        assert_eq!(c.get(k(1)), Some(1));
        c.insert(k(3), 3, 4);
        assert!(c.get(k(2)).is_none());
        assert_eq!(c.bytes, 8);
    }
    #[test]
    fn same_length_new_content() {
        begin();
        let a = sample(b"aa", false, || Ok((48000, vec![1.]))).unwrap();
        let b = sample(b"ab", false, || Ok((48000, vec![2.]))).unwrap();
        assert_ne!(a.2, b.2);
        assert_eq!(sample(b"aa", false, || panic!()).unwrap().1, a.1);
    }
}

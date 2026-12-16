// Fixed-address statics for large generator caches.
//
// The JS bridges reserve fixed regions of the wasm linear memory (features at
// 16 MiB, structures at 24 MiB, convert at 28 MiB, sim at 30 MiB). Large Rust
// caches that would otherwise grow the static data segment past D263_BASE
// (6.25 MiB) live in the reserved 24.0625..28 MiB region instead. Each module
// defines a `#[repr(C)]` layout struct and places its statics at
// `BASE + core::mem::offset_of!(Layout, field)`.
//
// These addresses are never written by a data segment and are zero-filled at
// instantiation, matching the previous `.bss` behaviour.

use core::marker::PhantomData;
use core::ops::{Deref, DerefMut};

pub struct Fixed<T> {
    addr: usize,
    _marker: PhantomData<*mut T>,
}

unsafe impl<T> Sync for Fixed<T> {}

impl<T> Fixed<T> {
    pub const fn new(addr: usize) -> Self {
        Fixed { addr, _marker: PhantomData }
    }

    #[inline(always)]
    pub fn addr(&self) -> usize {
        self.addr
    }
}

impl<T> Deref for Fixed<T> {
    type Target = T;

    #[inline(always)]
    fn deref(&self) -> &T {
        unsafe { &*(self.addr as *const T) }
    }
}

impl<T> DerefMut for Fixed<T> {
    #[inline(always)]
    fn deref_mut(&mut self) -> &mut T {
        unsafe { &mut *(self.addr as *mut T) }
    }
}

impl<T, const N: usize> Fixed<[T; N]> {
    #[inline(always)]
    pub fn as_ptr(&self) -> *const T {
        self.addr as *const T
    }

    #[inline(always)]
    pub fn as_mut_ptr(&mut self) -> *mut T {
        self.addr as *mut T
    }

    #[inline(always)]
    pub fn len(&self) -> usize {
        N
    }

    #[inline(always)]
    pub fn is_empty(&self) -> bool {
        N == 0
    }
}

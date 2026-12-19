#!/usr/bin/env python3
"""Create git worktrees by copy-on-write cloning an existing worktree.

`git worktree add` already shares the object database between worktrees, but it
still inflates and writes every tracked file from scratch, and it gives you none
of your gitignored files (node_modules, .env, build caches), so you reinstall and
rebuild in every worktree.

On a copy-on-write filesystem (APFS on macOS; btrfs or XFS on Linux; ReFS, which Dev
Drives are, on Windows) we can instead clone the source worktree's directory tree in
O(metadata): the clone shares data blocks with the source until either side writes.
Git is then used to verify the clone and fix up whatever differs, so the result is a
normal worktree. Anywhere else (ext4, NTFS, another volume) it's a regular checkout.

    from cow_worktree import create_worktree
    create_worktree("my-feature")                    # new branch off the current HEAD
    create_worktree("existing-branch", "/some/path")  # check out an existing branch

    $ python3 cow_worktree.py my-feature [path] [--base origin/main] [-v]
"""
from __future__ import annotations

import argparse
import ctypes
import errno
import hashlib
import logging
import os
import re
import shutil
import stat
import struct
import subprocess
import sys
import time
import urllib.parse
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Iterable, Iterator

__all__ = ["create_worktree", "WorktreeError"]

log = logging.getLogger("cow_worktree")


class WorktreeError(RuntimeError):
    pass


class CloneUnsupported(OSError):
    """The filesystem can't CoW-clone between these two paths (e.g. different volumes)."""


# Variables that pin git to one repo/index. If we're invoked from inside a git hook
# they would silently redirect every command below to the wrong worktree.
_GIT_LOCAL_ENV = {
    "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX", "GIT_IMPLICIT_WORK_TREE",
}


def _run_git(cwd: str | os.PathLike, *args: str, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    full = {k: v for k, v in os.environ.items() if k not in _GIT_LOCAL_ENV}
    full.update(env or {})
    return subprocess.run(["git", *args], cwd=cwd, env=full, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, encoding="utf-8", errors="surrogateescape")


def _git(cwd: str | os.PathLike, *args: str, check: bool = True, env: dict[str, str] | None = None) -> str:
    proc = _run_git(cwd, *args, env=env)
    if check and proc.returncode != 0:
        raise WorktreeError(f"`git {' '.join(args)}` failed in {cwd}:\n{proc.stderr.strip()}")
    return proc.stdout


def _git_ok(cwd: str | os.PathLike, *args: str) -> bool:
    return _run_git(cwd, *args).returncode == 0


def _warn(msg: str) -> None:
    print(f"cow_worktree: warning: {msg}", file=sys.stderr)


# --------------------------------------------------------------------------- cloning
#
# Each platform has:
#   _check_clonable(src, dest)  raises CloneUnsupported unless files can be CoW-cloned from
#                               the source worktree into dest, before anything is cloned;
#   _clone(src, dst, roots)     clones one file, symlink or whole directory tree to dst (which
#                               doesn't exist yet); roots are the two worktrees' top folders;
#   _ATOMIC                     whether a directory clone that fails leaves nothing behind.

_PROBE = ".cow-worktree-probe"
_TAG_MOUNT_POINT = 0xA0000003  # a Windows junction (pnpm's and npm's links, always absolute)


def _is_link(st: os.stat_result) -> bool:
    return stat.S_ISLNK(st.st_mode) or getattr(st, "st_reparse_tag", 0) == _TAG_MOUNT_POINT


def _a_file(src: Path) -> str | None:
    """Some regular file in the source worktree, to clone first as a probe."""
    for root, _dirs, files in os.walk(src):
        for name in files:
            path = os.path.join(root, name)
            if not os.path.islink(path):
                return path
    return None


def _probe(src: Path, dest: Path, clone) -> None:
    """Clone one of the source's files into dest and delete it again: a filesystem (or a
    pair of volumes) that can't clone says so here, before any other work."""
    path = _a_file(src)
    if path is None:
        return
    probe = os.path.join(dest, f"{_PROBE}-{uuid.uuid4().hex}")
    try:
        clone(path, probe)
    finally:
        if os.path.lexists(probe):
            os.unlink(probe)


if sys.platform == "darwin":
    _libc = ctypes.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
    _libc.clonefile.argtypes = (ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint32)
    _libc.clonefile.restype = ctypes.c_int
    _CLONE_NOFOLLOW = 0x0001
    _ATOMIC = True

    def _clone(src: str, dst: str, roots: tuple[Path, Path] | None = None) -> None:
        """APFS clonefile(2): a file, a symlink, or a whole directory tree in one atomic syscall.

        Apple's man page "strongly discourages" cloning directories (recommending
        copyfile(3), which clones file by file). We do it anyway because it's ~15x
        faster on a 60k-file tree (0.4s vs 6s), and because it's atomic we can fall
        back to going file by file if a directory clone ever fails.
        """
        if _libc.clonefile(os.fsencode(src), os.fsencode(dst), _CLONE_NOFOLLOW) != 0:
            err = ctypes.get_errno()
            exc_type = CloneUnsupported if err in (errno.EXDEV, errno.ENOTSUP) else OSError
            raise exc_type(err, os.strerror(err), src)

    def _check_clonable(src: Path, dest: Path) -> None:
        _probe(src, dest, _clone)

elif sys.platform.startswith("linux"):
    # btrfs, XFS (made with reflink=1, mkfs.xfs's default since 2019), bcachefs, and ZFS 2.2+
    # with block cloning on. Linux has no directory clone: cp clones file by file (FICLONE),
    # keeping modes, times and links, much faster than Python could.
    _ATOMIC = False

    def _cp(src: str, dst: str, *flags: str) -> None:
        proc = subprocess.run(["cp", *flags, "--reflink=always", "--", src, dst],
                              stderr=subprocess.PIPE, encoding="utf-8", errors="replace")
        if proc.returncode != 0:
            raise OSError(errno.EIO, proc.stderr.strip() or f"cp exited with {proc.returncode}", src)

    def _clone(src: str, dst: str, roots: tuple[Path, Path] | None = None) -> None:
        _cp(src, dst, "-a")

    def _check_clonable(src: Path, dest: Path) -> None:
        # Without this, cp on ext4 would go through a whole tree, failing file by file, before
        # saying it can't (and a busybox cp has no --reflink at all).
        try:
            _probe(src, dest, _cp)
        except OSError as exc:
            raise CloneUnsupported(exc.errno or errno.ENOTSUP, exc.strerror or str(exc), exc.filename) from None

elif sys.platform == "win32":
    # ReFS, which Dev Drives are, clones blocks (FSCTL_DUPLICATE_EXTENTS_TO_FILE); NTFS can't.
    # There's no directory clone, so files are cloned one by one, on threads (the kernel calls
    # release the GIL), through \\?\ paths, as node_modules goes past 260 characters.
    import threading
    from ctypes import wintypes as _w

    _ATOMIC = False
    _k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _k32.CreateFileW.argtypes = (_w.LPCWSTR, _w.DWORD, _w.DWORD, ctypes.c_void_p, _w.DWORD, _w.DWORD, _w.HANDLE)
    _k32.CreateFileW.restype = _w.HANDLE
    _k32.DeviceIoControl.argtypes = (_w.HANDLE, _w.DWORD, ctypes.c_void_p, _w.DWORD, ctypes.c_void_p, _w.DWORD,
                                     ctypes.POINTER(_w.DWORD), ctypes.c_void_p)
    _k32.GetFileInformationByHandleEx.argtypes = (_w.HANDLE, ctypes.c_int, ctypes.c_void_p, _w.DWORD)
    _k32.SetFileInformationByHandle.argtypes = (_w.HANDLE, ctypes.c_int, ctypes.c_void_p, _w.DWORD)
    _k32.GetVolumeInformationByHandleW.argtypes = (_w.HANDLE, _w.LPWSTR, _w.DWORD, ctypes.POINTER(_w.DWORD),
                                                   ctypes.POINTER(_w.DWORD), ctypes.POINTER(_w.DWORD), _w.LPWSTR, _w.DWORD)
    _k32.CloseHandle.argtypes = (_w.HANDLE,)
    for _f in (_k32.DeviceIoControl, _k32.GetFileInformationByHandleEx, _k32.SetFileInformationByHandle,
               _k32.GetVolumeInformationByHandleW, _k32.CloseHandle):
        _f.restype = _w.BOOL

    _GENERIC_READ, _GENERIC_WRITE, _SHARE_ALL = 0x80000000, 0x40000000, 7
    _CREATE_NEW, _OPEN_EXISTING = 1, 3
    _FLAG_BACKUP_SEMANTICS, _FLAG_OPEN_REPARSE_POINT = 0x02000000, 0x00200000
    _FILE_BASIC_INFO, _FILE_STANDARD_INFO, _FILE_END_OF_FILE_INFO = 0, 1, 6
    _FSCTL_SET_SPARSE, _FSCTL_SET_REPARSE_POINT = 0x000900C4, 0x000900A4
    _FSCTL_GET_INTEGRITY, _FSCTL_SET_INTEGRITY = 0x0009027C, 0x0009C280
    _FSCTL_DUPLICATE_EXTENTS = 0x00098344
    _SUPPORTS_BLOCK_REFCOUNTING = 0x08000000
    _ATTR_DIRECTORY, _ATTR_SPARSE = 0x10, 0x200
    _ATTRS_KEPT = 0x2027  # read-only, hidden, system, archive, not content indexed

    class _BasicInfo(ctypes.Structure):  # FILE_BASIC_INFO
        _fields_ = [("CreationTime", ctypes.c_longlong), ("LastAccessTime", ctypes.c_longlong),
                    ("LastWriteTime", ctypes.c_longlong), ("ChangeTime", ctypes.c_longlong),
                    ("FileAttributes", _w.DWORD)]

    class _Integrity(ctypes.Structure):  # FSCTL_GET_INTEGRITY_INFORMATION_BUFFER
        _fields_ = [("ChecksumAlgorithm", _w.WORD), ("Reserved", _w.WORD), ("Flags", _w.DWORD),
                    ("ChecksumChunkSizeInBytes", _w.DWORD), ("ClusterSizeInBytes", _w.DWORD)]

    class _SetIntegrity(ctypes.Structure):  # FSCTL_SET_INTEGRITY_INFORMATION_BUFFER
        _fields_ = [("ChecksumAlgorithm", _w.WORD), ("Reserved", _w.WORD), ("Flags", _w.DWORD)]

    class _Extents(ctypes.Structure):  # DUPLICATE_EXTENTS_DATA
        _fields_ = [("FileHandle", _w.HANDLE), ("SourceFileOffset", ctypes.c_longlong),
                    ("TargetFileOffset", ctypes.c_longlong), ("ByteCount", ctypes.c_longlong)]

    def _error(path: str) -> OSError:
        code = ctypes.get_last_error()
        return OSError(0, ctypes.FormatError(code).strip(), path, code)

    def _open(path: str, access: int, disposition: int, flags: int = 0) -> int:
        handle = _k32.CreateFileW(path, access, _SHARE_ALL, None, disposition, flags, None)
        if handle is None or handle == _w.HANDLE(-1).value:
            raise _error(path)
        return handle

    def _ioctl(handle: int, code: int, path: str, buf=None, size: int = 0, out=None, out_size: int = 0) -> None:
        if not _k32.DeviceIoControl(handle, code, buf, size, out, out_size, ctypes.byref(_w.DWORD()), None):
            raise _error(path)

    def _long(path: str) -> str:
        """An extended-length path (\\\\?\\C:\\...), which isn't limited to 260 characters."""
        if path.startswith("\\\\?\\"):
            return path
        path = os.path.abspath(path)
        return "\\\\?\\UNC\\" + path[2:] if path.startswith("\\\\") else "\\\\?\\" + path

    def _short(path: str) -> str:
        if path.startswith("\\\\?\\UNC\\"):
            return "\\\\" + path[8:]
        return path[4:] if path.startswith("\\\\?\\") else path

    class _StandardInfo(ctypes.Structure):  # FILE_STANDARD_INFO
        _fields_ = [("AllocationSize", ctypes.c_longlong), ("EndOfFile", ctypes.c_longlong),
                    ("NumberOfLinks", _w.DWORD), ("DeletePending", _w.BOOLEAN), ("Directory", _w.BOOLEAN)]

    def _clone_file(src: str, dst: str) -> None:
        """Block-clone one file, with its times and attributes. Its size and times are asked of the
        file itself: a folder's listing can have a hardlinked file's (pnpm's) out of date."""
        hs = _open(src, _GENERIC_READ, _OPEN_EXISTING)
        try:
            basic, standard = _BasicInfo(), _StandardInfo()
            for kind, info in ((_FILE_BASIC_INFO, basic), (_FILE_STANDARD_INFO, standard)):
                if not _k32.GetFileInformationByHandleEx(hs, kind, ctypes.byref(info), ctypes.sizeof(info)):
                    raise _error(src)
            size = standard.EndOfFile
            hd = _open(dst, _GENERIC_READ | _GENERIC_WRITE, _CREATE_NEW)
            try:
                if size:
                    integrity = _Integrity()
                    _ioctl(hs, _FSCTL_GET_INTEGRITY, src, None, 0, ctypes.byref(integrity), ctypes.sizeof(integrity))
                    # A clone must have its source's integrity setting, which can only be set while the
                    # file's empty. (Dev Drives refuse it, having none.)
                    same = _SetIntegrity(integrity.ChecksumAlgorithm, 0, integrity.Flags)
                    _k32.DeviceIoControl(hd, _FSCTL_SET_INTEGRITY, ctypes.byref(same), ctypes.sizeof(same),
                                         None, 0, ctypes.byref(_w.DWORD()), None)
                    # Sparse while it's made as long as its source, so that allocates nothing.
                    _ioctl(hd, _FSCTL_SET_SPARSE, dst)
                    eof = ctypes.c_longlong(size)
                    if not _k32.SetFileInformationByHandle(hd, _FILE_END_OF_FILE_INFO, ctypes.byref(eof), 8):
                        raise _error(dst)
                    # Whole clusters (the last one goes past the end), at most 4 GiB less one at a time.
                    cluster = integrity.ClusterSizeInBytes or 4096
                    end, step = -(-size // cluster) * cluster, (1 << 32) - cluster
                    extents = _Extents(hs, 0, 0, 0)
                    for offset in range(0, end, step):
                        extents.SourceFileOffset = extents.TargetFileOffset = offset
                        extents.ByteCount = min(step, end - offset)
                        _ioctl(hd, _FSCTL_DUPLICATE_EXTENTS, dst, ctypes.byref(extents), ctypes.sizeof(extents))
                    if not basic.FileAttributes & _ATTR_SPARSE:
                        dense = ctypes.c_ubyte(0)
                        _ioctl(hd, _FSCTL_SET_SPARSE, dst, ctypes.byref(dense), 1)
                # Last, so nothing after it changes them: its times, and its read-only bit and the like.
                basic.FileAttributes &= _ATTRS_KEPT
                if not _k32.SetFileInformationByHandle(hd, _FILE_BASIC_INFO, ctypes.byref(basic), ctypes.sizeof(basic)):
                    raise _error(dst)
            finally:
                _k32.CloseHandle(hd)
        finally:
            _k32.CloseHandle(hs)

    def _make_junction(target: str, link: str) -> None:
        """A junction at `link` (a new, empty folder made one) to `target`, a plain absolute path."""
        os.mkdir(link)
        sub, show = ("\\??\\" + target).encode("utf-16-le"), target.encode("utf-16-le")
        names = sub + b"\0\0" + show + b"\0\0"
        data = struct.pack("<HHHH", 0, len(sub), len(sub) + 2, len(show)) + names
        raw = struct.pack("<IHH", _TAG_MOUNT_POINT, len(data), 0) + data
        handle = _open(link, _GENERIC_WRITE, _OPEN_EXISTING, _FLAG_BACKUP_SEMANTICS | _FLAG_OPEN_REPARSE_POINT)
        try:
            _ioctl(handle, _FSCTL_SET_REPARSE_POINT, link, ctypes.create_string_buffer(raw, len(raw)), len(raw))
        finally:
            _k32.CloseHandle(handle)

    def _clone_link(src: str, dst: str, st: os.stat_result, roots: tuple[Path, Path] | None) -> None:
        target = os.readlink(src)
        if st.st_reparse_tag != _TAG_MOUNT_POINT:
            os.symlink(target, dst, target_is_directory=bool(st.st_file_attributes & _ATTR_DIRECTORY))
            return
        # A junction into the source worktree points at the same place in the clone instead, as
        # a relative symlink would; it would otherwise share, say, node_modules/.pnpm with the source.
        target = _short(target)
        if roots is not None:
            old, new = (_short(os.path.abspath(r)) for r in roots)
            folded, prefix = os.path.normcase(target), os.path.normcase(old).rstrip("\\")
            if folded == prefix or folded.startswith(prefix + "\\"):
                target = new + target[len(prefix):]
        _make_junction(target, dst)

    def _clone_dir(src: str, dst: str, st: os.stat_result, roots: tuple[Path, Path] | None) -> None:
        failed = threading.Event()

        def clone_file(s: str, d: str) -> None:
            if failed.is_set():
                return
            try:
                _clone_file(s, d)
            except BaseException:
                failed.set()
                raise

        made: list[tuple[str, os.stat_result]] = []
        with ThreadPoolExecutor() as pool:
            jobs = []
            try:
                todo = [(src, dst, st)]
                while todo and not failed.is_set():
                    s, d, dst_st = todo.pop()
                    os.mkdir(d)
                    made.append((d, dst_st))
                    with os.scandir(s) as it:
                        for entry in it:
                            est, to = entry.stat(follow_symlinks=False), os.path.join(d, entry.name)
                            if _is_link(est):
                                _clone_link(entry.path, to, est, roots)
                            elif stat.S_ISDIR(est.st_mode):
                                todo.append((entry.path, to, est))
                            else:
                                jobs.append(pool.submit(clone_file, entry.path, to))
            except BaseException:
                failed.set()
                raise
            for job in jobs:
                job.result()
        for d, dst_st in reversed(made):  # once filled, which changed their times
            os.utime(d, ns=(dst_st.st_atime_ns, dst_st.st_mtime_ns))

    def _clone(src: str, dst: str, roots: tuple[Path, Path] | None = None) -> None:
        src, dst = _long(src), _long(dst)
        st = os.lstat(src)
        if _is_link(st):
            _clone_link(src, dst, st, roots)
        elif stat.S_ISDIR(st.st_mode):
            _clone_dir(src, dst, st, roots)
        else:
            _clone_file(src, dst)

    def _check_clonable(src: Path, dest: Path) -> None:
        if os.stat(src).st_dev != os.stat(dest).st_dev:
            raise CloneUnsupported(errno.EXDEV, "the new worktree would be on another drive", str(dest))
        handle = _open(str(src), 0, _OPEN_EXISTING, _FLAG_BACKUP_SEMANTICS)
        try:
            flags, name = _w.DWORD(), ctypes.create_unicode_buffer(64)
            if not _k32.GetVolumeInformationByHandleW(handle, None, 0, None, None, ctypes.byref(flags), name, 64):
                raise _error(str(src))
        finally:
            _k32.CloseHandle(handle)
        if not flags.value & _SUPPORTS_BLOCK_REFCOUNTING:
            raise CloneUnsupported(errno.ENOTSUP, f"{name.value or 'this drive'} can't clone files (ReFS and Dev Drives can)",
                                   str(src))

else:
    _ATOMIC = False

    def _clone(src: str, dst: str, roots: tuple[Path, Path] | None = None) -> None:
        raise CloneUnsupported(errno.ENOTSUP, "no copy-on-write clone support on this platform", src)

    def _check_clonable(src: Path, dest: Path) -> None:
        raise CloneUnsupported(errno.ENOTSUP, "no copy-on-write clone support on this platform", str(src))


def _clone_tree(src: Path, dst: Path, skip: set[str]) -> None:
    """CoW-clone the contents of `src` into the existing directory `dst`, except `skip`.

    `skip` holds paths relative to `src`. Directories with nothing to skip inside are
    cloned whole; we only descend into directories that contain a skipped path.
    """
    ancestors = {p.rsplit("/", i)[0] for p in skip for i in range(1, p.count("/") + 1)}

    def descend(rel: str) -> None:
        s, d = os.path.join(src, rel), os.path.join(dst, rel)
        if rel:
            os.mkdir(d)
        with os.scandir(s) as it:
            entries = list(it)
        for entry in entries:
            r = f"{rel}/{entry.name}" if rel else entry.name
            if r in skip:
                continue
            is_dir = entry.is_dir(follow_symlinks=False)
            if is_dir and r in ancestors:
                descend(r)
                continue
            try:
                _clone(entry.path, os.path.join(dst, r), (src, dst))
            except CloneUnsupported:
                raise
            except OSError as exc:
                if not _ATOMIC:  # part of it may be there: create_worktree starts over without cloning
                    raise
                if is_dir:  # directory clones are atomic: nothing was created, so go piecewise
                    descend(r)
                elif not (entry.is_file(follow_symlinks=False) or entry.is_symlink()):
                    _warn(f"not cloning special file {r!r}: {exc.strerror}")  # socket, fifo, ...
                else:
                    raise
        if rel:
            shutil.copystat(s, d, follow_symlinks=False)

    descend("")


def _remove(path: str | os.PathLike) -> None:
    """Delete a file, link or folder tree (with read-only files, on Windows), never following a
    link: a symlink, or a junction, which os.unlink takes away without what it points at."""
    def writable(func, p, _exc) -> None:
        if not _is_link(os.lstat(p)):  # chmod can follow a link to an unrelated file
            os.chmod(p, stat.S_IWRITE)
        func(p)

    if sys.platform == "win32":
        path = _long(os.fspath(path))  # node_modules goes past 260 characters
    try:
        st = os.lstat(path)
    except FileNotFoundError:
        return
    link = _is_link(st)
    if stat.S_ISDIR(st.st_mode) and not link:
        handler = {"onexc" if sys.version_info >= (3, 12) else "onerror": writable} if sys.platform == "win32" else {}
        shutil.rmtree(path, **handler)
    else:
        if sys.platform == "win32" and not link and not st.st_mode & stat.S_IWRITE:
            os.chmod(path, stat.S_IWRITE)
        os.unlink(path)


# --------------------------------------------------------------------------- index transplant
#
# Git's index caches each file's stat data (ctime, mtime, inode, size, ...) so that
# `git status` can skip hashing files that haven't changed. Clones get new inodes and
# ctimes, so with a fresh index git would have to re-hash every tracked file once --
# with git's collision-detecting SHA-1 that costs more than the clone saves (~3s for
# 320MB here). Instead we copy the source's index and re-point its stat cache at the
# clones, for exactly the entries git itself would consider clean in the source.
# Format reference: https://git-scm.com/docs/index-format

def _read_index_snapshot(path: str) -> tuple[bytes, int] | None:
    """The index bytes plus the index file's mtime (needed for git's "racy clean" rule)."""
    try:
        with open(path, "rb") as f:
            return f.read(), os.fstat(f.fileno()).st_mtime_ns
    except FileNotFoundError:
        return None


def _stat_fields(st: os.stat_result) -> tuple[int, ...]:
    """The index's on-disk stat fields (all truncated to 32 bits), minus mode."""
    m = 0xFFFFFFFF
    return ((st.st_ctime_ns // 10**9) & m, st.st_ctime_ns % 10**9,
            (st.st_mtime_ns // 10**9) & m, st.st_mtime_ns % 10**9,
            st.st_dev & m, st.st_ino & m, st.st_uid & m, st.st_gid & m, st.st_size & m)


def _decode_varint(buf: bytearray, pos: int) -> tuple[int, int]:
    c = buf[pos]
    pos += 1
    val = c & 0x7F
    while c & 0x80:
        c = buf[pos]
        pos += 1
        val = ((val + 1) << 7) | (c & 0x7F)
    return val, pos


_S_IFMT, _S_IFREG, _S_IFLNK = 0o170000, 0o100000, 0o120000


def _transplant_index(snapshot: tuple[bytes, int], src: Path, dst: Path, dst_index: str,
                      hash_name: str) -> tuple[int, int] | None:
    """Write `dst`'s index as a copy of the source's, re-pointing its stat cache at the clones.

    `snapshot` must have been read BEFORE cloning; the source files are lstat'ed now,
    AFTER cloning. An entry is reused only if the source file's stat data still exactly
    matches the index (so it wasn't modified between git recording it and our clone)
    and the entry isn't "racy" (modified in the same instant the index was written).
    That's git's own trust rule, applied more strictly: every field is compared,
    regardless of core.checkStat / core.trustCtime. All other entries get zeroed stat
    data, which forces git to hash those files the next time it looks at them.

    Returns (entries reused, total entries), or None if the index uses a feature this
    doesn't handle (split index, sparse checkout/index, unknown required extension).
    """
    raw, index_mtime_ns = snapshot
    hlen = hashlib.new(hash_name).digest_size
    data = bytearray(raw)
    trailer = bytes(data[-hlen:])
    if data[:4] != b"DIRC" or (any(trailer) and hashlib.new(hash_name, data[:-hlen]).digest() != trailer):
        return None
    version, count = struct.unpack_from(">II", data, 4)
    if version not in (2, 3, 4):
        return None

    src_b, dst_b = os.fsencode(src) + b"/", os.fsencode(dst) + b"/"
    pos, prev_name, reused = 12, b"", 0
    for _ in range(count):
        start = pos
        recorded = struct.unpack_from(">10I", data, pos)  # ctime s/ns, mtime s/ns, dev, ino, mode, uid, gid, size
        mode = recorded[6]
        recorded = recorded[:6] + recorded[7:]
        pos += 40 + hlen
        flags_at = pos
        (flags,) = struct.unpack_from(">H", data, pos)
        pos += 2
        xflags = 0
        if flags & 0x4000:  # extended flags (v3+)
            (xflags,) = struct.unpack_from(">H", data, pos)
            pos += 2
        if version == 4:  # path is prefix-compressed against the previous entry; no padding
            strip, pos = _decode_varint(data, pos)
            end = data.index(0, pos)
            name = prev_name[:len(prev_name) - strip] + bytes(data[pos:end])
            pos = end + 1
        else:  # full path, NUL-padded to a multiple of 8 bytes
            namelen = flags & 0xFFF
            end = data.index(0, pos) if namelen == 0xFFF else pos + namelen
            name = bytes(data[pos:end])
            pos = start + ((end - start + 8) & ~7)
        prev_name = name
        if xflags & 0x4000:  # skip-worktree => sparse checkout; leave it to git
            return None

        new = (0,) * 9
        stage, intent_to_add = (flags >> 12) & 3, xflags & 0x2000
        # recorded size 0 is also how git marks ("smudges") racily-clean entries: never trust it.
        if stage == 0 and not intent_to_add and recorded[-1] and (mode & _S_IFMT) in (_S_IFREG, _S_IFLNK):
            try:
                s, d = os.lstat(src_b + name), os.lstat(dst_b + name)
            except OSError:
                s = d = None
            if (s is not None
                    and _stat_fields(s) == recorded
                    and max(s.st_mtime_ns, s.st_ctime_ns) < index_mtime_ns            # not racy
                    and (s.st_mode & _S_IFMT) == (mode & _S_IFMT)
                    and ((mode & _S_IFMT) == _S_IFLNK or (s.st_mode & 0o100) == (mode & 0o100))
                    and (d.st_mode, d.st_size, d.st_mtime_ns) == (s.st_mode, s.st_size, s.st_mtime_ns)):
                new = _stat_fields(d)
                reused += 1
        struct.pack_into(">6I", data, start, *new[:6])
        struct.pack_into(">3I", data, start + 28, *new[6:])
        if flags & 0x8000:  # drop "assume unchanged" bits, as a fresh checkout would
            struct.pack_into(">H", data, flags_at, flags & ~0x8000)

    out = bytearray(data[:pos])
    end_of_exts = len(data) - hlen
    while pos < end_of_exts:
        sig = bytes(data[pos:pos + 4])
        (ext_size,) = struct.unpack_from(">I", data, pos + 4)
        nxt = pos + 8 + ext_size
        if not b"A" <= sig[:1] <= b"Z":
            return None  # required extension we don't understand (split index "link", sparse "sdir")
        if sig in (b"TREE", b"REUC"):  # cache-tree and resolve-undo are still valid
            out += data[pos:nxt]
        # Everything else is a droppable cache tied to the source worktree
        # (untracked cache, fsmonitor state, entry offset tables).
        pos = nxt
    out += hashlib.new(hash_name, out).digest()

    lock = dst_index + ".lock"  # git's own locking protocol
    with open(lock, "xb") as f:
        f.write(out)
    os.replace(lock, dst_index)
    return reused, count


# --------------------------------------------------------------------------- git helpers

def _worktrees(repo: Path) -> list[tuple[Path, str | None]]:
    """[(path, 'refs/heads/...' or None)] for every registered worktree."""
    listed = _run_git(repo, "worktree", "list", "--porcelain", "-z")
    # git before 2.36 (Ubuntu 22.04's is 2.34) has no -z: a line each, which a path can't have a newline in.
    lines = listed.stdout.split("\0") if listed.returncode == 0 else _git(repo, "worktree", "list", "--porcelain").split("\n")
    out, cur = [], None
    for line in lines:
        if line.startswith("worktree "):
            cur = [Path(os.path.realpath(line[len("worktree "):])), None]
            out.append(cur)
        elif line.startswith("branch ") and cur is not None:
            cur[1] = line[len("branch "):]
    return [(p, b) for p, b in out]


def _ref_exists(repo: Path, ref: str) -> bool:
    return _git_ok(repo, "rev-parse", "--verify", "--quiet", ref)


def _relative_inside(path: Path, root: Path) -> str | None:
    try:
        rel = path.relative_to(root)
    except ValueError:
        return None
    return rel.as_posix() if rel.parts else None


def _skip_set(src: Path, dest: Path, include_ignored: bool, exclude: Iterable[str]) -> set[str]:
    skip = {".git"}
    # Other worktrees nested inside the source (e.g. .claude/worktrees/*), including dest.
    for wt, _ in _worktrees(src):
        rel = _relative_inside(wt, src)
        if rel:
            skip.add(rel)
    # Submodule checkouts have a `.git` file pointing at the *source's* module dir;
    # leave them empty, exactly like `git worktree add` does.
    if (src / ".gitmodules").is_file():
        out = _git(src, "config", "--file", ".gitmodules", "-z", "--get-regexp", r"\.path$", check=False)
        skip.update(rec.split("\n", 1)[1] for rec in out.split("\0") if "\n" in rec)
    if not include_ignored:
        out = _git(src, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory")
        skip.update(p.rstrip("/") for p in out.split("\0") if p)
    skip.update(Path(p).as_posix().strip("/") for p in exclude)
    return skip


# --------------------------------------------------------------------------- virtualenvs
#
# A Python virtualenv records its own absolute path: in its scripts' shebangs, its activate
# scripts and pyvenv.cfg, and its editable installs (`uv sync`, `pip install -e .`), whose .pth
# files, finders and direct_url.json name the project's folder. Cloned as it is, a venv in the
# new worktree would run the source's Python and import the source's code, so tests there
# would quietly check the source. Wherever it names the source, it's made to name the new
# worktree instead.

# Where a venv was made, as its activate script and pyvenv.cfg (Python 3.11+'s) record it.
_MADE_AT = re.compile(rb"(?:VIRTUAL_ENV=(?:\$\(cygpath )?|^command = .* )(['\"]?)([^'\"\r\n]+?)\1\)?[ \t\r]*$", re.M)
_MAX_REPOINTED = 2 << 20  # bytes: far more than any script or install record


def _virtualenvs(src: Path, skip: set[str]) -> list[str]:
    """The Python virtualenvs that will be cloned: the ignored folders with a pyvenv.cfg, and
    those right inside an ignored top-level folder (direnv's .direnv/python-3.12, tox's
    .tox/py312). One that's untracked but not ignored needs nothing: `git clean` drops it."""
    listed = _git(src, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory", check=False)
    found = set()
    for p in listed.split("\0"):
        if p.endswith("/pyvenv.cfg"):  # a folder ignored by its own .gitignore (uv's, Python 3.13's) has its files listed
            found.add(p[:-len("/pyvenv.cfg")])
        elif p.endswith("/"):
            folder = p.rstrip("/")
            if os.path.isfile(src / folder / "pyvenv.cfg"):
                found.add(folder)
            elif "/" not in folder:
                try:
                    with os.scandir(src / folder) as it:
                        found.update(f"{folder}/{e.name}" for e in it
                                     if e.is_dir(follow_symlinks=False) and os.path.isfile(os.path.join(e.path, "pyvenv.cfg")))
                except OSError:
                    pass
    return sorted(rel for rel in found if not _skipped(rel, skip))


def _skipped(rel: str, skip: set[str]) -> bool:
    """Whether `rel`, or a folder it's in, isn't cloned."""
    parts = rel.split("/")
    return any("/".join(parts[:i]) in skip for i in range(1, len(parts) + 1))


def _forms(path: str) -> list[str]:
    """`path` as a venv's files write it: as it is, and as a file URL (direct_url.json's); on
    Windows also with forward slashes, and with doubled backslashes (in Python and JSON strings)."""
    url = path.replace(os.sep, "/")
    forms = [path, "file://" + ("" if url.startswith("/") else "/") + urllib.parse.quote(url, safe="/:")]
    if os.sep == "\\":
        forms += [url, path.replace("\\", "\\\\")]
    return forms


def _venv_files(venv: Path) -> Iterator[Path]:
    """What in a venv can name where it is: pyvenv.cfg, its scripts (shebangs, activate scripts),
    and in site-packages, editable installs' records (.pth files, setuptools' finders, egg-links,
    direct_url.json) and links (flit's --symlink)."""
    def entries(folder: Path) -> list[os.DirEntry]:
        try:
            folder = folder.resolve()
            if not folder.is_relative_to(venv):
                return []
            with os.scandir(folder) as it:
                return list(it)
        except OSError:
            return []

    yield venv / "pyvenv.cfg"
    for folder in ("bin", "Scripts"):
        yield from (Path(e.path) for e in entries(venv / folder))
    for site in [*venv.glob("lib*/*/site-packages"), venv / "Lib" / "site-packages"]:
        for e in entries(site):
            if e.name.endswith(".dist-info"):
                if not _is_link(e.stat(follow_symlinks=False)):
                    yield Path(e.path, "direct_url.json")
            elif (e.is_symlink() or e.name.endswith((".pth", ".egg-link"))
                  or (e.name.startswith("__editable__") and e.name.endswith(".py"))):
                yield Path(e.path)


def _repoint_virtualenv(src: Path, dest: Path, rel: str) -> None:
    """Make the clone of the venv at `rel` name the new worktree wherever it names the source."""
    venv, windows = dest / rel, os.sep == "\\"
    # The clone can contain links back to the source or a shared environment. Only rewrite
    # files in this venv, which must itself be a real directory inside the new worktree.
    if venv.resolve() != venv or not venv.is_relative_to(dest):
        return

    def fold(b: bytes) -> bytes:  # Windows' paths are any case
        return b.lower() if windows else b

    roots = {str(src)}
    if sys.platform == "darwin" and str(src).startswith("/private/"):
        roots.add(str(src)[len("/private"):])  # /tmp and /var, as a venv made there spells them
    for recorded in ("pyvenv.cfg", "bin/activate", "Scripts/activate"):
        try:
            path = (venv / recorded).resolve()
            if not path.is_relative_to(venv):
                continue
            text = path.read_bytes()
        except OSError:
            continue
        for match in _MADE_AT.finditer(text):  # made in the source, perhaps through a symlink to it
            made = os.fsdecode(match.group(2))
            for suffix in {"/" + rel, os.sep + rel.replace("/", os.sep)}:
                root = made[:-len(suffix)] if made.endswith(suffix) else ""
                if root and os.path.normcase(os.path.realpath(root)) == os.path.normcase(str(src)):
                    roots.add(root)
    table: dict[bytes, bytes] = {}
    for root in roots:
        for old, new in zip(_forms(root), _forms(str(dest))):
            table.setdefault(fold(os.fsencode(old)), os.fsencode(new))
    # Longest first, and whole: a path that only starts like the source's (<source>-other) is another.
    olds = b"|".join(re.escape(old) for old in sorted(table, key=len, reverse=True))
    pattern = re.compile(rb"(?<![\w.\-])(" + olds + rb")(?=[/\\'\"\s:;,)\]]|$)", re.M | (re.I if windows else 0))

    seen, changed, stuck = set(), 0, []
    for path in _venv_files(venv):
        try:
            st = os.lstat(path)
        except OSError:
            continue
        if (st.st_dev, st.st_ino) in seen:  # once each (lib64 is often lib): a second pass could go deeper
            continue
        seen.add((st.st_dev, st.st_ino))
        if stat.S_ISLNK(st.st_mode):
            target = os.readlink(path)
            for root in sorted(roots, key=len, reverse=True):
                at, prefix = os.path.normcase(target), os.path.normcase(root)
                if at == prefix or at.startswith(prefix + os.sep):
                    new_target = str(dest) + target[len(root):]
                    if not Path(new_target).resolve().is_relative_to(dest):
                        break
                    os.unlink(path)
                    os.symlink(new_target, path, target_is_directory=os.path.isdir(new_target))
                    changed += 1
                    break
            continue
        if not stat.S_ISREG(st.st_mode) or st.st_size > _MAX_REPOINTED:
            continue
        data = path.read_bytes()
        folded = fold(data)
        if not any(old in folded for old in table):
            continue
        if b"\0" in data[:8192]:  # a binary, like Windows' Scripts/*.exe launchers, can't be rewritten
            stuck.append(path.relative_to(venv).as_posix())
            continue
        new = pattern.sub(lambda m: table[fold(m.group(1))], data)
        if new != data:
            with open(path, "r+b") as f:  # in place: its mode stays, as do any hardlinks to it
                f.write(new)
                f.truncate()
            changed += 1
    log.debug("virtualenv %s/: re-pointed %d files at the new worktree", rel, changed)
    if stuck:
        names = ", ".join(stuck[:3]) + (f" and {len(stuck) - 3} more" if len(stuck) > 3 else "")
        _warn(f"{rel}/ is a Python virtualenv whose launchers ({names}) still run the source worktree's Python; "
              f"recreate it in the new worktree")


def _repoint_virtualenvs(src: Path, dest: Path, venvs: list[str]) -> None:
    for rel in venvs:
        try:
            _repoint_virtualenv(src, dest, rel)
        except Exception as exc:  # worth a warning, never a failed worktree
            _warn(f"couldn't re-point the Python virtualenv {rel}/ at the new worktree ({exc}); recreate it there")


# --------------------------------------------------------------------------- main entry point

def create_worktree(
    branch: str,
    path: str | os.PathLike | None = None,
    *,
    base: str | None = None,
    source: str | os.PathLike = ".",
    include_ignored: bool = True,
    exclude: Iterable[str] = (),
    with_changes: bool = False,
    timings: dict[str, float] | None = None,
) -> Path:
    """Create a worktree for `branch` by CoW-cloning the worktree at `source`.

    branch:          existing local branch, a branch that exists on exactly one remote
                     (a tracking branch is created), or a new branch name.
    path:            where to put it (default: <main worktree>.worktrees/<branch>, a sibling dir).
    base:            start point for a *new* branch (default: the source worktree's HEAD).
    source:          worktree to clone from (default: the one containing the cwd).
    include_ignored: also clone gitignored files (node_modules, .env, build caches...).
    exclude:         extra paths (relative to the source worktree) not to clone.
    with_changes:    for a new branch off the source's HEAD: bring the source's uncommitted
                     changes too (staged, unstaged and untracked), a snapshot as they are now.
    timings:         if given, filled with seconds spent in each phase.

    The result is a normal worktree: tracked files match `branch` exactly, the index
    is fresh, and uncommitted/untracked changes in `source` are NOT carried over (unless
    `with_changes`). Gitignored files ARE carried over (as a snapshot of the source's).
    """
    t = time.perf_counter()

    def lap(name: str) -> None:
        nonlocal t
        now = time.perf_counter()
        if timings is not None:
            timings[name] = timings.get(name, 0.0) + now - t
        t = now

    src = Path(os.path.realpath(_git(source, "rev-parse", "--show-toplevel").strip()))
    src_head = _git(src, "rev-parse", "--verify", "HEAD^{commit}").strip()
    worktrees = _worktrees(src)

    # Resolve what we'll check out *before* doing any work, so failures are cheap.
    local = _ref_exists(src, f"refs/heads/{branch}")
    if local:
        if base is not None:
            raise WorktreeError(f"branch {branch!r} already exists; `base` only applies to new branches")
        for wt, wt_branch in worktrees:
            if wt_branch == f"refs/heads/{branch}":
                raise WorktreeError(f"branch {branch!r} is already checked out at {wt}")
        checkout = ["checkout", "-q", branch]
        plain = [], [branch]  # what `git worktree add` is told: before the path, and after it
    else:
        _git(src, "check-ref-format", "--branch", branch)
        remotes = [] if base is not None else _git(
            src, "for-each-ref", "--format=%(refname:short)", f"refs/remotes/*/{branch}").split()
        if len(remotes) == 1:
            checkout = ["checkout", "-q", "-b", branch, "--track", remotes[0]]
            plain = ["--track", "-b", branch], [remotes[0]]
        else:
            if base is not None:  # fail fast; but hand git the name so e.g. origin/main sets upstream
                _git(src, "rev-parse", "--verify", f"{base}^{{commit}}")
            checkout = ["checkout", "-q", "-b", branch, base or src_head]
            plain = ["-b", branch], [base or src_head]
    if with_changes and (local or base is not None or checkout[4:5] == ["--track"]):
        raise WorktreeError("the source's changes only come along onto a new branch off its HEAD")
    if with_changes and _git(src, "ls-files", "-u").strip():
        _warn("the source has unresolved conflicts, so its changes don't come along")
        with_changes = False

    main_wt = worktrees[0][0]
    dest = Path(path) if path is not None else main_wt.parent / f"{main_wt.name}.worktrees" / branch.replace("/", "-")
    dest = Path(os.path.realpath(dest))
    if dest.exists() and any(dest.iterdir()):
        raise WorktreeError(f"{dest} already exists and is not empty")
    lap("resolve")

    # 0. Where nothing can be cloned (ext4, NTFS, another volume), it's just `git worktree add`
    #    (its hook run below, as for a clone).
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        _check_clonable(src, dest.parent)
    except CloneUnsupported as exc:
        _warn(f"copy-on-write cloning unavailable ({exc.strerror}); doing a regular checkout")
        _git(src, "-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", *plain[0], str(dest), *plain[1])
        lap("worktree add")
        if with_changes:
            _carry_changes(src, dest, _skip_set(src, dest, True, exclude), clone=False)
            lap("changes")
        return _post_checkout(dest, lap)

    # 1. Register the worktree (HEAD detached at the source's HEAD) without writing any files.
    _git(src, "worktree", "add", "-q", "--no-checkout", "--detach", str(dest), src_head)
    try:
        src_index = _git(src, "rev-parse", "--path-format=absolute", "--git-path", "index").strip()
        dst_index = _git(dest, "rev-parse", "--path-format=absolute", "--git-path", "index").strip()
        hash_name = _git(src, "rev-parse", "--show-object-format").strip()
        snapshot = _read_index_snapshot(src_index)  # must be read BEFORE cloning
        lap("worktree add")
        cloned, venvs = True, []
        try:
            # 2. Clone the source's files. Tracked, untracked and ignored files all come
            #    along at this point; the steps below make git's view consistent again.
            skip = _skip_set(src, dest, include_ignored, exclude)
            with ThreadPoolExecutor(1) as pool:  # the Python virtualenvs among them, found meanwhile
                found = pool.submit(_virtualenvs, src, skip) if include_ignored else None
                _clone_tree(src, dest, skip)
            venvs = found.result() if found else []
        except OSError as exc:
            # A file that couldn't be cloned (one in use, say): never worse than `git worktree
            # add`, so start over without cloning.
            _warn(f"couldn't clone {exc.filename or 'a file'} ({exc.strerror or exc}); doing a regular checkout")
            cloned = False
            for child in dest.iterdir():
                if child.name != ".git":
                    _remove(child)
        if cloned:  # the virtualenvs cloned still name the source: they're to name this worktree
            _repoint_virtualenvs(src, dest, venvs)
        lap("clone")
        # 3. Build the index. Fast path: the source's index with its stat cache re-pointed
        #    at the clones. Fallback: the source HEAD's tree with an empty stat cache.
        #    Not on Windows: Git for Windows records no inode or change time (its ctime is the
        #    creation time), so an edit that kept a file's size and mtime couldn't be caught.
        transplanted = None
        if cloned and snapshot is not None and sys.platform != "win32":
            transplanted = _transplant_index(snapshot, src, dest, dst_index, hash_name)
        if transplanted is None:
            _git(dest, "read-tree", src_head)
            log.debug("index: built from tree (every tracked file will be hashed once)")
        else:
            log.debug("index: reused cached stat data for %d of %d entries", *transplanted)
        lap("index")
        # Hash whatever the index can't vouch for, so later git commands stay fast.
        _git(dest, "update-index", "-q", "--refresh", check=False)
        lap("refresh")
        # 4. Undo the source's uncommitted changes (only rewrites files that differ) and
        #    drop its untracked files. Ignored files (node_modules, .env, ...) are kept.
        _git(dest, "reset", "-q", "--hard")
        _git(dest, "clean", "-q", "-f", "-f", "-d")
        lap("reset+clean")
        # 5. Move to the requested branch: a normal checkout, so only files that differ
        #    between the source HEAD and the branch are written. Hooks are deferred to
        #    below so that a failing hook can't fail (and tear down) a finished worktree.
        _git(dest, "-c", "core.hooksPath=/dev/null", *checkout)
        lap("checkout")
        # 6. On another commit, what the source ignored that this one doesn't (its .gitignore
        #    differs) would show as untracked here: gone, as `git worktree add` never made it.
        if _git(dest, "rev-parse", "HEAD").strip() != src_head:
            _git(dest, "clean", "-q", "-f", "-f", "-d")
            lap("clean")
        # 7. The source's uncommitted changes, when they're to come along: onto a worktree with
        #    none, so a file it's added, untracked here till then, isn't in the way.
        if with_changes:
            _carry_changes(src, dest, skip if cloned else _skip_set(src, dest, True, exclude), clone=cloned)
            lap("changes")
    except BaseException:
        _git(src, "worktree", "remove", "--force", "--force", str(dest), check=False)
        try:
            _remove(dest)
        except OSError:
            pass
        raise

    return _post_checkout(dest, lap)


def _intent_to_add(src: Path) -> list[str]:
    """Paths the index has as intent to add (`git add -N`), which `git stash create` refuses to save."""
    out = _git(src, "status", "--porcelain=v2", "-z", "--untracked-files=no")
    return [entry.split(" ", 8)[8] for entry in out.split("\0") if entry.startswith("1 .A ")]


def _carry_changes(src: Path, dest: Path, skip: set[str], clone: bool) -> None:
    """The source's uncommitted changes onto `dest`, a worktree at the same commit with none:
    its tracked ones as `git stash` has them, the staged staged, without touching the source
    (`stash create` makes the stash's commits, and no ref); and its untracked files, cloned if
    `clone` (else copied), but what `skip` holds (nested worktrees and repositories, `exclude`s)."""
    # An intent-to-add entry can't be stashed ("Entry ... not uptodate"): it's taken out of the
    # stash's index (a copy, the source's untouched) and carried as an untracked file would be,
    # then made intent to add again in dest.
    intent = _intent_to_add(src)
    temp, env = None, None
    try:
        if intent:
            index = Path(_git(src, "rev-parse", "--path-format=absolute", "--git-path", "index").strip())
            temp = index.with_name(f"{index.name}.cow-{uuid.uuid4().hex}")  # beside it: a split index's shared index too
            shutil.copyfile(index, temp)
            env = {"GIT_INDEX_FILE": str(temp)}
            _git(src, "reset", "-q", "--", *intent, env=env)
        # The stash's commits need a name to be made by, which a machine may have none of.
        stash = _git(src, "-c", "user.name=cow_worktree", "-c", "user.email=cow_worktree@localhost", "stash", "create",
                     env=env).strip()
        if stash and not _git_ok(dest, "stash", "apply", "-q", "--index", stash):
            _git(dest, "stash", "apply", "-q", stash)  # what's staged can't be told apart (an intent to add, say): as edits
        copied = []
        for rel in _git(src, "ls-files", "-z", "--others", "--exclude-standard", env=env).split("\0"):
            # A folder (rel ends in /) is a repository of its own, which git lists so and doesn't look in.
            if not rel or rel.endswith("/") or any(rel == s or rel.startswith(f"{s}/") for s in skip):
                continue
            source, target = src / rel, dest / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            if clone:
                try:
                    _clone(str(source), str(target))
                    copied.append(rel)
                    continue
                except OSError:
                    _remove(target)
            if source.is_symlink():
                os.symlink(os.readlink(source), target)
            else:
                shutil.copy2(source, target)
            copied.append(rel)
        again = [rel for rel in copied if rel in intent]
        if again:  # as the source has them, not as the untracked files they came as
            _git(dest, "add", "-N", "--", *again, check=False)
    finally:
        if temp and os.path.lexists(temp):
            os.unlink(temp)


def _git_version() -> tuple[int, ...]:
    """git's version: "git version 2.43.0", "2.39.5 (Apple Git-154)", "2.47.1.windows.1"."""
    found = re.search(r"(\d+)\.(\d+)", _git(".", "version"))
    return (int(found.group(1)), int(found.group(2))) if found else (0, 0)


def _post_checkout(dest: Path, lap) -> Path:
    """The post-checkout hook, as `git worktree add` runs it: <null oid> <new HEAD> 1. Like
    git, a failing hook is reported but doesn't undo the worktree."""
    new_head = _git(dest, "rev-parse", "HEAD").strip()
    env = {k: v for k, v in os.environ.items() if k not in _GIT_LOCAL_ENV}
    args = ["0" * len(new_head), new_head, "1"]
    if _git_version() >= (2, 36):
        command = ["git", "hook", "run", "--ignore-missing", "post-checkout", "--", *args]
    else:  # no `git hook` yet: the hook itself, from core.hooksPath (the worktree's own folder its start) or the repo's
        hooks = _git(dest, "config", "core.hooksPath", check=False).strip() or _git(dest, "rev-parse", "--git-path", "hooks").strip()
        hook = os.path.join(dest, os.path.expanduser(hooks), "post-checkout")
        command = [hook, *args] if os.access(hook, os.X_OK) else None
    if command:
        try:
            ran = subprocess.run(command, cwd=dest, env=env, stdout=2)  # keep our stdout clean: the CLI prints only the path
        except OSError as exc:
            _warn(f"couldn't run the post-checkout hook: {exc}")
        else:
            if ran.returncode != 0:
                _warn(f"post-checkout hook exited with status {ran.returncode}")
    lap("hooks")
    return dest


def _utf8_io() -> None:
    """Paths come in and go out in UTF-8, as git's do: on Windows, piped, they'd be in its code
    page (Claude Code's hook input too), or fail."""
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Create a git worktree by copy-on-write cloning the current one.")
    ap.add_argument("branch", help="existing or new branch name")
    ap.add_argument("path", nargs="?", help="where to create it (default: <repo>.worktrees/<branch>)")
    ap.add_argument("--base", help="start point for a new branch (default: current HEAD)")
    ap.add_argument("--source", default=".", help="worktree to clone from (default: current)")
    ap.add_argument("--no-ignored", action="store_true", help="don't clone gitignored files")
    ap.add_argument("--exclude", action="append", default=[], metavar="PATH",
                    help="path (relative to the source worktree) not to clone; repeatable")
    ap.add_argument("--with-changes", action="store_true",
                    help="for a new branch off the source's HEAD: bring its uncommitted changes too (staged, unstaged, untracked)")
    ap.add_argument("-v", "--verbose", action="store_true", help="print a timing breakdown")
    args = ap.parse_args(argv)
    _utf8_io()
    if args.verbose:
        logging.basicConfig(level=logging.DEBUG, format="  %(message)s", stream=sys.stderr)
    timings: dict[str, float] = {}
    try:
        dest = create_worktree(args.branch, args.path, base=args.base, source=args.source,
                               include_ignored=not args.no_ignored, exclude=args.exclude,
                               with_changes=args.with_changes, timings=timings)
    except WorktreeError as exc:
        print(f"cow_worktree: {exc}", file=sys.stderr)
        return 1
    if args.verbose:
        for name, secs in timings.items():
            print(f"  {name:<12} {secs * 1000:8.1f} ms", file=sys.stderr)
        print(f"  {'total':<12} {sum(timings.values()) * 1000:8.1f} ms", file=sys.stderr)
    print(dest)
    return 0


if __name__ == "__main__":
    sys.exit(main())

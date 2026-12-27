// Loaded only into the harness's own DuckStation copies, next to hidewin.m (DYLD_INSERT_LIBRARIES, set by emu.py).
// DuckStation cannot share the console's memory with other programs on a Mac. When it asks the system for that memory,
// it gets a file's instead (AE_EMU_SHARE), which emu.py maps as well. So the tests read and write the game's memory
// without stopping the emulator, which costs 50 ms each time.
#include <fcntl.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#include <unistd.h>

static kern_return_t entry(vm_map_t task, memory_object_size_t *size, memory_object_offset_t offset, vm_prot_t perm, mach_port_t *handle, mem_entry_name_port_t parent) {
    const char *path = getenv("AE_EMU_SHARE");
    if (path && (perm & MAP_MEM_NAMED_CREATE) && *size >= (2 << 20)) {
        int fd = open(path, O_RDWR | O_CREAT | O_TRUNC, 0600);
        void *p = fd >= 0 && !ftruncate(fd, (off_t)*size) ? mmap(NULL, *size, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0) : MAP_FAILED;
        if (fd >= 0) close(fd);
        if (p != MAP_FAILED) {
            kern_return_t r = mach_make_memory_entry_64(task, size, (memory_object_offset_t)p, VM_PROT_READ | VM_PROT_WRITE, handle, parent);
            fprintf(stderr, "sharemem: %llu bytes, asked for %#x: %d\n", (unsigned long long)*size, perm, r);
            if (r == KERN_SUCCESS) return r;
            munmap(p, *size);
        }
    }
    return mach_make_memory_entry_64(task, size, offset, perm, handle, parent);
}

__attribute__((used)) static struct { const void *with, *what; } swap[] __attribute__((section("__DATA,__interpose"))) = {{(const void *)entry, (const void *)mach_make_memory_entry_64}};

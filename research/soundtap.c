// Loaded only into the harness's own DuckStation copies, and only if AE_SOUND_OUT is set (emu.py).
// Writes what the emulator is about to play into that file (32-bit float or 16-bit samples as they come, their kind in
// <file>.txt) and hands silence to the loudspeaker instead.
#include <AudioToolbox/AudioToolbox.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static AURenderCallbackStruct real;
static FILE *out;

static OSStatus tap(void *ref, AudioUnitRenderActionFlags *flags, const AudioTimeStamp *t, UInt32 bus, UInt32 n, AudioBufferList *io) {
    OSStatus r = real.inputProc(real.inputProcRefCon, flags, t, bus, n, io);
    for (UInt32 i = 0; io && i < io->mNumberBuffers; i++) {
        if (out) fwrite(io->mBuffers[i].mData, 1, io->mBuffers[i].mDataByteSize, out);
        memset(io->mBuffers[i].mData, 0, io->mBuffers[i].mDataByteSize);
    }
    if (out) fflush(out);
    return r;
}

static OSStatus my_set(AudioUnit u, AudioUnitPropertyID id, AudioUnitScope scope, AudioUnitElement el, const void *data, UInt32 size) {
    const char *path = getenv("AE_SOUND_OUT");
    if (path && id == kAudioUnitProperty_StreamFormat && scope == kAudioUnitScope_Input) {
        const AudioStreamBasicDescription *d = data;
        char name[1024]; snprintf(name, sizeof name, "%s.txt", path);
        FILE *f = fopen(name, "w");
        if (f) { fprintf(f, "%.0f %u %u %u\n", d->mSampleRate, d->mChannelsPerFrame, d->mBitsPerChannel, (unsigned)d->mFormatFlags); fclose(f); }
    }
    if (path && id == kAudioUnitProperty_SetRenderCallback) {
        real = *(const AURenderCallbackStruct *)data;
        if (!out) out = fopen(path, "wb");
        AURenderCallbackStruct mine = { tap, NULL };
        return AudioUnitSetProperty(u, id, scope, el, &mine, sizeof mine);
    }
    return AudioUnitSetProperty(u, id, scope, el, data, size);
}

__attribute__((used, section("__DATA,__interpose"))) static struct { const void *with, *what; } swap[] = {
    { (const void *)my_set, (const void *)AudioUnitSetProperty },
};

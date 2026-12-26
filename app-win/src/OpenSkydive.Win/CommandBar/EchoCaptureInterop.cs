using System.Runtime.InteropServices;

namespace OpenSkydive.CommandBar;

/// <summary>
/// COM declarations for <see cref="EchoCapture"/>: the Windows Voice Capture DSP (<c>CLSID_CWMAudioAEC</c>, a DMO in
/// every Windows since Vista), its property store, and the audio session calls that opt out of ducking.
/// </summary>
static class EchoCaptureInterop
{
    public static readonly Guid CLSID_CWMAudioAEC = new("745057C7-F353-4F2D-A7EE-58434477730E");
    public static readonly Guid MFPKEY_WMAAECMA = new("6F52C567-0360-4BD2-9617-CCBF1421C939");
    public const uint PID_SYSTEM_MODE = 2, PID_DMO_SOURCE_MODE = 3, PID_DEVICE_INDEXES = 4;
    public const int SINGLE_CHANNEL_AEC = 0;
    public static readonly Guid MEDIATYPE_Audio = new("73647561-0000-0010-8000-00AA00389B71");
    public static readonly Guid MEDIASUBTYPE_PCM = new("00000001-0000-0010-8000-00AA00389B71");
    public static readonly Guid FORMAT_WaveFormatEx = new("05589F81-C356-11CE-BF01-00AA0055595A");
    public const uint DMO_OUTPUT_DATA_BUFFERF_INCOMPLETE = 0x01000000;
    public static readonly Guid IID_IAudioSessionManager = new("BFA971F1-4D5E-40BB-935E-967039BFBEE4");
    public const int eRender = 0;
    /// <summary>PKEY_AudioEndpoint_FormFactor: 3 headphones, 5 headset.</summary>
    public static readonly Guid PKEY_FormFactor = new("1DA5D803-D492-4EDD-8C23-E0C0FFEE7F0E");

    [StructLayout(LayoutKind.Sequential)]
    public struct PROPERTYKEY { public Guid fmtid; public uint pid; }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    public struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public int intVal;
        [FieldOffset(8)] public short boolVal;
        [FieldOffset(8)] public uint uintVal;
        public static PROPVARIANT I4(int v) => new() { vt = 3, intVal = v };
        public static PROPVARIANT Bool(bool v) => new() { vt = 11, boolVal = (short)(v ? -1 : 0) };
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct DMO_MEDIA_TYPE
    {
        public Guid majortype, subtype;
        public int bFixedSizeSamples, bTemporalCompression;
        public uint lSampleSize;
        public Guid formattype;
        public nint pUnk;
        public uint cbFormat;
        public nint pbFormat;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct DMO_OUTPUT_DATA_BUFFER
    {
        public nint pBuffer;
        public uint dwStatus;
        public long rtTimestamp, rtTimelength;
    }

    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IPropertyStore
    {
        [PreserveSig] int GetCount(out uint count);
        [PreserveSig] int GetAt(uint index, out PROPERTYKEY key);
        [PreserveSig] int GetValue(ref PROPERTYKEY key, out PROPVARIANT value);
        [PreserveSig] int SetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
        [PreserveSig] int Commit();
    }

    [Guid("D8AD0F58-5494-4102-97C5-EC798E59BCF4"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IMediaObject
    {
        [PreserveSig] int GetStreamCount(out uint inputs, out uint outputs);
        [PreserveSig] int GetInputStreamInfo(uint index, out uint flags);
        [PreserveSig] int GetOutputStreamInfo(uint index, out uint flags);
        [PreserveSig] int GetInputType(uint index, uint typeIndex, nint type);
        [PreserveSig] int GetOutputType(uint index, uint typeIndex, nint type);
        [PreserveSig] int SetInputType(uint index, nint type, uint flags);
        [PreserveSig] int SetOutputType(uint index, ref DMO_MEDIA_TYPE type, uint flags);
        [PreserveSig] int GetInputCurrentType(uint index, nint type);
        [PreserveSig] int GetOutputCurrentType(uint index, nint type);
        [PreserveSig] int GetInputSizeInfo(uint index, out uint size, out uint lookahead, out uint alignment);
        [PreserveSig] int GetOutputSizeInfo(uint index, out uint size, out uint alignment);
        [PreserveSig] int GetInputMaxLatency(uint index, out long latency);
        [PreserveSig] int SetInputMaxLatency(uint index, long latency);
        [PreserveSig] int Flush();
        [PreserveSig] int Discontinuity(uint index);
        [PreserveSig] int AllocateStreamingResources();
        [PreserveSig] int FreeStreamingResources();
        [PreserveSig] int GetInputStatus(uint index, out uint flags);
        [PreserveSig] int ProcessInput(uint index, nint buffer, uint flags, long timestamp, long timelength);
        [PreserveSig] int ProcessOutput(uint flags, uint count, [In, Out] DMO_OUTPUT_DATA_BUFFER[] buffers, out uint status);
        [PreserveSig] int Lock(int locked);
    }

    [Guid("BFA971F1-4D5E-40BB-935E-967039BFBEE4"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioSessionManager
    {
        [PreserveSig] int GetAudioSessionControl(nint sessionGuid, uint streamFlags, [MarshalAs(UnmanagedType.IUnknown)] out object? control);
        [PreserveSig] int GetSimpleAudioVolume(nint sessionGuid, uint streamFlags, out nint volume);
    }

    [Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int state);
        [PreserveSig] int GetDisplayName(out nint name);
        [PreserveSig] int SetDisplayName(nint name, nint context);
        [PreserveSig] int GetIconPath(out nint path);
        [PreserveSig] int SetIconPath(nint path, nint context);
        [PreserveSig] int GetGroupingParam(out Guid param);
        [PreserveSig] int SetGroupingParam(ref Guid param, nint context);
        [PreserveSig] int RegisterAudioSessionNotification(nint client);
        [PreserveSig] int UnregisterAudioSessionNotification(nint client);
        [PreserveSig] int GetSessionIdentifier(out nint id);
        [PreserveSig] int GetSessionInstanceIdentifier(out nint id);
        [PreserveSig] int GetProcessId(out uint pid);
        [PreserveSig] int IsSystemSoundsSession();
        [PreserveSig] int SetDuckingPreference(int optOut);
    }
}

[ComVisible(true), Guid("59EFF8B9-938C-4A26-82F2-95CB84CDC837"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMediaBuffer
{
    [PreserveSig] int SetLength(uint length);
    [PreserveSig] int GetMaxLength(out uint maxLength);
    [PreserveSig] int GetBufferAndLength(out nint buffer, out uint length);
}

/// <summary>
/// The output buffer the DSP writes into: fixed native memory, reused for every read. It and its interface live at
/// namespace level and public because the DSP calls it through a COM-callable wrapper, which .NET builds only for a
/// type visible from COM: nested in the internal EchoCaptureInterop, every start failed with "The specified type must
/// be visible from COM" and the app fell back to plain capture (branch-office laptop, 2026-12-27).
/// </summary>
[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public sealed class MediaBuffer : IMediaBuffer, IDisposable
{
    public readonly nint Data;
    public readonly uint Max;
    public uint Length;
    public MediaBuffer(uint max) { Max = max; Data = Marshal.AllocHGlobal((int)max); }
    public int SetLength(uint length) { if (length > Max) return unchecked((int)0x80070057); Length = length; return 0; }
    public int GetMaxLength(out uint maxLength) { maxLength = Max; return 0; }
    public int GetBufferAndLength(out nint buffer, out uint length) { buffer = Data; length = Length; return 0; }
    public void Dispose() => Marshal.FreeHGlobal(Data);
}

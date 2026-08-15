using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class ClipNestNative
{
    private const int SwRestore = 9;
    private const byte VkControl = 0x11;
    private const byte VkV = 0x56;
    private const uint KeyUp = 0x0002;

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr processId);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool AttachThreadInput(uint sourceThread, uint targetThread, bool attach);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool ShowWindowAsync(IntPtr window, int command);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool BringWindowToTop(IntPtr window);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetForegroundWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern IntPtr SetFocus(IntPtr window);

    [DllImport("user32.dll")]
    private static extern void keybd_event(byte virtualKey, byte scanCode, uint flags, UIntPtr extraInfo);

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length == 1 && string.Equals(args[0], "set-text", StringComparison.OrdinalIgnoreCase))
        {
            Console.InputEncoding = new UTF8Encoding(false);
            string text = Console.In.ReadToEnd();
            if (string.IsNullOrEmpty(text)) Clipboard.Clear();
            else Clipboard.SetText(text, TextDataFormat.UnicodeText);
            return 0;
        }

        if (args.Length == 1 && string.Equals(args[0], "foreground", StringComparison.OrdinalIgnoreCase))
        {
            Console.Write(GetForegroundWindow().ToInt64());
            return 0;
        }

        if (args.Length == 2 && string.Equals(args[0], "paste", StringComparison.OrdinalIgnoreCase))
        {
            long rawHandle;
            if (!long.TryParse(args[1], out rawHandle)) return 2;
            IntPtr target = new IntPtr(rawHandle);
            if (target == IntPtr.Zero) target = GetForegroundWindow();
            if (!Activate(target)) return 3;
            Thread.Sleep(120);
            Paste();
            return 0;
        }

        return 1;
    }

    private static bool Activate(IntPtr target)
    {
        if (!IsWindow(target)) return false;

        IntPtr foreground = GetForegroundWindow();
        uint currentThread = GetCurrentThreadId();
        uint targetThread = GetWindowThreadProcessId(target, IntPtr.Zero);
        uint foregroundThread = GetWindowThreadProcessId(foreground, IntPtr.Zero);
        bool attachedTarget = false;
        bool attachedForeground = false;

        try
        {
            if (targetThread != 0 && targetThread != currentThread)
                attachedTarget = AttachThreadInput(currentThread, targetThread, true);
            if (foregroundThread != 0 && foregroundThread != currentThread && foregroundThread != targetThread)
                attachedForeground = AttachThreadInput(currentThread, foregroundThread, true);

            ShowWindowAsync(target, SwRestore);
            BringWindowToTop(target);
            SetForegroundWindow(target);
            SetFocus(target);
            return GetForegroundWindow() == target;
        }
        finally
        {
            if (attachedForeground) AttachThreadInput(currentThread, foregroundThread, false);
            if (attachedTarget) AttachThreadInput(currentThread, targetThread, false);
        }
    }

    private static void Paste()
    {
        keybd_event(VkControl, 0, 0, UIntPtr.Zero);
        keybd_event(VkV, 0, 0, UIntPtr.Zero);
        keybd_event(VkV, 0, KeyUp, UIntPtr.Zero);
        keybd_event(VkControl, 0, KeyUp, UIntPtr.Zero);
    }
}

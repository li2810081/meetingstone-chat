using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

// One process per wheel gesture. Only inspect the high (currently held) bit.
internal static class WheelRelease
{
    private enum Key { Escape = 0x1B, F6 = 0x75, F7 = 0x76, F8 = 0x77, F9 = 0x78 }

    [DllImport("user32.dll", ExactSpelling = true)]
    private static extern short GetAsyncKeyState(Key key);

    private static int Main(string[] args)
    {
        Key trigger;
        switch (args.Length == 1 ? args[0] : null)
        {
            case "F6": trigger = Key.F6; break;
            case "F7": trigger = Key.F7; break;
            case "F8": trigger = Key.F8; break;
            case "F9": trigger = Key.F9; break;
            default: return 2;
        }

        var clock = Stopwatch.StartNew();
        bool down = false;
        try
        {
            while (true)
            {
                // Leave a small margin for the Windows scheduler before the 10s limit.
                if (clock.ElapsedMilliseconds >= 9900 || GetAsyncKeyState(Key.Escape) < 0)
                {
                    Console.WriteLine("cancel");
                    return 0;
                }
                if (GetAsyncKeyState(trigger) >= 0)
                {
                    Console.WriteLine(down ? "up" : "tap");
                    return 0;
                }
                if (!down)
                {
                    Console.WriteLine("down");
                    Console.Out.Flush();
                    down = true;
                }
                Thread.Sleep(8);
            }
        }
        catch (IOException) { return 1; } // The parent closed its pipe.
    }
}

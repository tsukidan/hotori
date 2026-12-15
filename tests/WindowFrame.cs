using System;
using System.Runtime.InteropServices;

// Read the disposable test window's actual region without capturing the desktop.
public static class WindowFrame {
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int id, out int value, int size);
    [DllImport("user32.dll")] static extern int GetWindowRgn(IntPtr h, IntPtr region);
    [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref Point point);
    [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int x,int y,int w,int h);
    [DllImport("gdi32.dll")] static extern bool PtInRegion(IntPtr r,int x,int y);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr r);
    struct Rect { public int x,y,w,h; }
    struct Point { public int x,y; }

    public static string Check(IntPtr h) {
        // A correct HWND region alone can still leave Mica in all four corners.
        const int systemBackdropType = 38, noBackdrop = 1;
        int backdrop;
        if (DwmGetWindowAttribute(h, systemBackdropType, out backdrop, sizeof(int)) == 0 && backdrop != noBackdrop)
            return "unexpected system backdrop " + backdrop;
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        IntPtr r = CreateRectRgn(0,0,0,0);
        try {
            if (GetWindowRgn(h,r)==0) return "full";
            Rect outer,client;
            Point p=new Point();
            GetWindowRect(h,out outer); GetClientRect(h,out client); ClientToScreen(h,ref p);
            int x=p.x-outer.x,y=p.y-outer.y,w=client.w,hgt=client.h;
            double radius=36*GetDpiForWindow(h)/96.0;
            for(int i=0;i<w;i++) for(int j=0;j<hgt;j++) {
                double dx=Math.Max(0,radius-Math.Min(i+.5,w-i-.5));
                double dy=Math.Max(0,radius-Math.Min(j+.5,hgt-j-.5));
                if(dx==0 && dy==0 && i>0 && j>0 && i<w-1 && j<hgt-1) continue;
                double d=Math.Sqrt(dx*dx+dy*dy);
                if(Math.Abs(d-radius)>2 && PtInRegion(r,x+i,y+j)!=(d<radius))
                    return "unexpected region at "+i+","+j+" of "+w+"x"+hgt;
            }
            return "rounded";
        } finally { DeleteObject(r); }
    }
}

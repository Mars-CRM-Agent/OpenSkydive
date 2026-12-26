// The Windows twin of window.swift: same arguments, physical pixels. Never takes the focus.
using System; using System.Drawing; using System.Globalization; using System.Runtime.InteropServices; using System.Windows.Forms;
class W : Form {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  protected override bool ShowWithoutActivation { get { return true; } }
  [STAThread] static void Main(string[] a) {
    SetProcessDPIAware();
    var f = new W();
    f.Text = a[0]; f.BackColor = Color.FromArgb(255, Color.FromArgb(int.Parse(a[1], NumberStyles.HexNumber)));
    f.AutoScaleMode = AutoScaleMode.None; f.StartPosition = FormStartPosition.Manual; f.TopMost = true; f.ShowInTaskbar = false;
    int x = int.Parse(a[2]), y = int.Parse(a[3]), step = 0; f.Bounds = new Rectangle(x, y, int.Parse(a[4]), int.Parse(a[5]));
    f.Controls.Add(new Label { Text = a[7], Font = new Font("Segoe UI", 30, FontStyle.Bold, GraphicsUnit.Pixel), ForeColor = Color.White, AutoSize = true, Location = new Point(20, f.Height / 2 - 40) });
    if (a[6] == "move") { var t = new Timer { Interval = 30 }; t.Tick += delegate { step++; f.Left = x + step * 9 % 450; }; t.Start(); }
    Application.Run(f);
  }
}

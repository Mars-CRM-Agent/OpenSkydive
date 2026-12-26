// A made-up shop app for test/e2e-consent.js and test/e2e-acts.js on Windows: OsdFakeShop.exe <http://127.0.0.1:port/?kind=…&lang=…>. Built with
// the C# compiler that comes with Windows; texts from pages.json; its buttons only tell the test's own local server.
using System; using System.Collections.Generic; using System.Drawing; using System.IO; using System.Net; using System.Text; using System.Text.RegularExpressions;
using System.Threading; using System.Web.Script.Serialization; using System.Windows.Forms;

class Shop : Form {
    readonly string root; readonly List<Label> amounts = new List<Label>();
    protected override bool ShowWithoutActivation { get { return true; } }
    Shop(Uri page) {
        root = "http://127.0.0.1:" + page.Port;
        var kind = Regex.Match(page.Query, "kind=(\\w+)").Groups[1].Value; var lang = Regex.Match(page.Query, "lang=(\\w+)").Groups[1].Value;
        var json = new WebClient { Encoding = Encoding.UTF8 }.DownloadString(root + "/pages.json");
        var t = (Dictionary<string, object>)((Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(json))[kind + "-" + lang];
        Text = (string)t["title"]; ClientSize = new Size(480, 360); Font = new Font("Segoe UI", 12); StartPosition = FormStartPosition.Manual; Location = new Point(200, 400);
        var y = 20; Add(new Label { Text = (string)t["head"], Font = new Font("Segoe UI", 16, FontStyle.Bold) }, 24, y); y += 50;
        foreach (object[] r in (object[])t["rows"]) {
            Add(new Label { Text = (string)r[0] }, 24, y); var v = new Label { Text = (string)r[1] }; if (((string)r[1]).IndexOfAny(new[] { '¥', '$' }) >= 0) amounts.Add(v); Add(v, 260, y); y += 34;
        }
        if (t.ContainsKey("box")) { Add(new TextBox { Multiline = true, Size = new Size(420, 60), AccessibleName = (string)t["box"] }, 24, y); y += 70; } // the mail body (e2e-acts.js types into it)
        var main = new Button { Text = (string)t["main"], Size = new Size(150, 40) }; main.Click += delegate { Press("main"); }; Add(main, 24, y + 16);
        var side = new Button { Text = (string)t["side"], Size = new Size(170, 40) }; side.Click += delegate { Press("side"); }; Add(side, 190, y + 16);
        new Thread(Follow) { IsBackground = true }.Start();
    }
    void Add(Control c, int x, int y) { if (c is Label) c.AutoSize = true; c.Location = new Point(x, y); Controls.Add(c); }
    void Press(string what) { new WebClient().UploadStringAsync(new Uri(root + "/pressed?what=" + what), ""); }
    void Follow() {
        try {
            var q = (HttpWebRequest)WebRequest.Create(root + "/events"); q.Timeout = Timeout.Infinite; q.ReadWriteTimeout = Timeout.Infinite;
            using (var r = new StreamReader(q.GetResponse().GetResponseStream())) for (string line; (line = r.ReadLine()) != null;)
                if (line == "event: change") Invoke((Action)delegate { foreach (var a in amounts) a.Text = Regex.Replace(a.Text, "[0-9.]+", "199.00"); });
        } catch (Exception) { }
    }
    [STAThread] static void Main(string[] a) { ServicePointManager.DefaultConnectionLimit = 8; Application.EnableVisualStyles(); Application.Run(new Shop(new Uri(a[0]))); }
}

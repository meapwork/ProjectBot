// A small app for the tests of desktop control (helper.test.ts). It says in its label what happened to it.
using System;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;

static class Fixture {
    [STAThread]
    static void Main(string[] a) {
        var f = new Form { Text = "Desk test", Width = 520, Height = 420, StartPosition = FormStartPosition.Manual, Location = new Point(60, 60), ShowInTaskbar = false };
        int added = 0;
        var said = new Label { Text = "Nothing yet", Name = "said", Left = 20, Top = 10, Width = 440 };
        Func<string, int, Button> button = (t, y) => { var b = new Button { Text = t, Left = 20, Top = y, Width = 200 }; f.Controls.Add(b); return b; };
        var icon = new Button { Left = 240, Top = 260, Width = 30, TabStop = false, AccessibleDescription = "Details" };
        f.Controls.Add(icon);
        button("Add", 40).Click += (s, e) => said.Text = "Added " + (++added);
        button("Delete all", 75).Click += (s, e) => said.Text = "Deleted";
        button("Ask", 110).Click += (s, e) => { var r = MessageBox.Show(f, "Send the report to everybody?", "Report", MessageBoxButtons.YesNo); said.Text = "Answered " + r; };
        var off = button("Not now", 145); off.Enabled = false;
        var name = new TextBox { AccessibleName = "Name", Left = 240, Top = 40, Width = 220 };
        var secret = new TextBox { AccessibleName = "Secret", Left = 240, Top = 75, Width = 220, UseSystemPasswordChar = true, Text = "hunter2" };
        var notes = new TextBox { AccessibleName = "Notes", Left = 240, Top = 110, Width = 220, Height = 80, Multiline = true, Text = "one" };
        secret.TextChanged += (s, e) => said.Text = "Secret of " + secret.TextLength;
        if (a.Length > 0 && a[0] == "open") secret.Visible = false;
        var draw = new Panel { Left = 20, Top = 200, Width = 200, Height = 120, BackColor = Color.SteelBlue };
        draw.MouseClick += (s, e) => said.Text = (e.Button == MouseButtons.Right ? "Right " : "Drawn ") + e.X + "," + e.Y;
        // A drag says where it began and ended.
        var begun = Point.Empty; draw.MouseDown += (s, e) => begun = e.Location; draw.MouseUp += (s, e) => { if (Math.Abs(e.X - begun.X) > 20) f.BeginInvoke(new Action(() => said.Text = "Dragged " + begun.X + "," + begun.Y + " to " + e.X + "," + e.Y)); };
        draw.MouseDoubleClick += (s, e) => f.BeginInvoke(new Action(() => said.Text = "Twice"));
        var size = new ComboBox { AccessibleName = "Size", Left = 240, Top = 200, Width = 220, DropDownStyle = ComboBoxStyle.DropDownList }; size.Items.AddRange(new object[] { "Small", "Large" });
        size.SelectedIndexChanged += (s, e) => said.Text = "Size " + size.Text; f.Controls.Add(size);
        f.Controls.Add(said); f.Controls.Add(name); f.Controls.Add(secret); f.Controls.Add(notes); f.Controls.Add(draw);
        // Nobody closes it when a test breaks off.
        new System.Threading.Timer(_ => Environment.Exit(0), null, 90000, Timeout.Infinite);
        Application.Run(f);
    }
}

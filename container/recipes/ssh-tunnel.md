# A tunnel from your computer

A tunnel makes a port of the server appear on your own computer, encrypted, through the
login you already have. It lasts for as long as the command runs, and shows nothing while
it works. Stop it with Ctrl+C.

**macOS, Linux and Windows 10 or later**, in a terminal or PowerShell:

```sh
ssh -N -L 8080:127.0.0.1:8080 you@server            # Tessellum on the server itself
ssh -N -L 8080:c12:45647 you@login.cluster.org      # on node c12, through a login node
```

The first number is the port on your computer. The rest is where Tessellum listens, as seen
from the machine you log in to. Then open `http://127.0.0.1:8080/?token=…`.

**PuTTY**: under **Connection > SSH > Tunnels**, enter `8080` as **Source port** and
`c12:45647` as **Destination**, choose **Add**, and then open the session.

## If it does not work

| Message | Meaning |
| --- | --- |
| `Address already in use` | Port 8080 of your computer is taken. Use another first number, also in the browser. |
| `Connection refused`, from the browser or the tunnel | Tessellum has stopped, or the node or port is wrong. |
| `administratively prohibited` | The login node does not allow tunnels. If you can log in to compute nodes, try `ssh -N -L 8080:127.0.0.1:45647 -J you@login.cluster.org you@c12`; otherwise ask your site. |
| `Open Tessellum again from where you started it` | The address is from an earlier start. |

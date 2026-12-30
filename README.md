# FiberX Dashboard

**See what your MTN FibreX line is doing:** speed, data used, who is connected, and when the internet went down.

FiberX is a small web dashboard that runs on your own computer and reads from the Huawei HG8145X7-10
fibre router that MTN supplies. Nothing is uploaded to a cloud service.

## What you can see

| Area | Details |
|---|---|
| Speed | Live download and upload for the whole line; a log of speed test results against a 50 Mbps plan |
| Data usage | Daily totals, per Wi-Fi network, date filters and CSV export |
| Devices | Who is online, on which band, nicknames, new-device flag and offline history |
| Reliability | Outage log, percentage of watched time online, fibre signal strength |
| Activity | Devices joining and leaving, with optional browser alerts |
| Appearance | Light and dark themes; show or hide sections |

## Run it

You need [Node.js](https://nodejs.org) (tested with version 24) and a computer on the router's network.
There are no packages to install.

    git clone https://github.com/emiiyaseyi/fiberx-dashboard.git
    cd fiberx-dashboard
    node server.js

Open http://localhost:8787 and sign in with your router's admin login.
On Windows you can double-click `start.cmd` instead.
If your router is not at `192.168.100.1`, set the `ROUTER_IP` environment variable.

## View it on your phone (optional)

1. Install [Tailscale](https://tailscale.com) on the computer and the phone, using the same account.
2. In the dashboard, under **Phone access**, set a password of at least 10 characters.
3. On the computer run `tailscale serve --bg 8787`, then open the `https://….ts.net` address it shows.

The computer must stay on. This path has not yet been tried over a live Tailscale connection.

## Limitations

- The only router changes it makes are blocking or unblocking Wi-Fi devices and restarting the router. Parental controls, site blocking and Wi-Fi settings are not built yet.
- History is recorded only while the program is running and signed in.
- The router does not appear to report data used by each device; use separate Wi-Fi networks to split usage.
- A fibre line has no SIM, so there is no SMS or USSD.
- Tested on one router: HG8145X7-10, software V5R024C00S151.
- The router uses a self-signed certificate, so its identity is not verified.

## Privacy

- The router password is kept in memory only and is never written to disk.
- `data/` (history, device names) and `captures/` (router page copies) stay on your computer. Git ignores both.
- The internet check connects to `1.1.1.1` and `8.8.8.8` every few seconds and sends no data.

## Credits

Feature ideas come from [FlyX Control](https://github.com/drinoayo/flyx-control), an app for the MTN FlyX 5G router.
This project is not affiliated with MTN or Huawei.

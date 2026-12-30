# FiberX Dashboard

A local web dashboard for the Huawei HG8145X7-10 fibre router supplied with MTN FibreX.
Feature ideas come from [FlyX Control](https://github.com/drinoayo/flyx-control), which targets a different router.

## Run

Needs Node.js (tested with 24) on a computer on the router's network. No packages to install.

    node server.js

Open http://localhost:8787 and sign in with the router's admin login. On Windows, `start.cmd` does both.
Set `ROUTER_IP` if the router is not at 192.168.100.1.

## Features

Live speed, daily and per-Wi-Fi-network usage, device list with nicknames, activity log,
outage and reliability history, fibre signal, speed results against a 50 Mbps plan,
date filters, CSV export, light and dark themes, and password-protected viewing over Tailscale.

It only reads from the router. Blocking, parental controls, Wi-Fi settings and restart are not built yet.

## Privacy

`data/` and `captures/` hold device names, addresses and router page copies. Git ignores both.
The router password is kept in memory only.

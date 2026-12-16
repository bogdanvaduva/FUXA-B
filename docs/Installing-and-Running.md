bSCADA is developed with NodeJS (backend) and Angular (frontend).

**Prebuilt Electron App** (first option)

You will need to be logged into github to access the download button for Electron Action Builds, 
click on the workflow and scroll down to Artifacts and click the download icon for you system

[Electron Action Builds](https://github.com/bogdanvaduva/bSCADA/actions/workflows/electron_latest.yml)

<img width="2082" height="531" alt="image" src="https://github.com/user-attachments/assets/cf0e5282-f1ef-48b3-a122-de2a2754cf19" />

**Upgrading from a desktop app named FUXA.** The desktop app is identified as bSCADA (application id
`com.bogdanvaduva.bscada`), so Windows installs it **next to** an older FUXA-named desktop app instead of over it.
At its first start bSCADA copies the old app's sign-in and view settings (`%APPDATA%\FUXA`) and its recent projects
and options (`%APPDATA%\fuxa-app`) to `%APPDATA%\bSCADA` and `%APPDATA%\bscada-app` (macOS: `~/Library/Application Support`,
Linux: `~/.config` and `~/.local/share`). Projects stay in the folders you chose. The old folders are left as they
were, so the old app still works; once bSCADA shows your projects, remove the old app from **Settings → Apps**
(it is listed as FUXA) and, if you like, delete the two old folders. The copy happens only once: if `bSCADA` already
exists, nothing is copied.

**Headless Portable Binaries** (alternative to Electron)

For headless deployments on embedded devices, servers, or systems without a GUI, bSCADA provides self-contained portable binaries that bundle the entire application (server, client) into a single executable file.

These binaries are ideal for industrial environments, IoT devices, and automated systems where no user interface is needed.

### Downloading Headless Binaries

Headless binaries are available as GitHub Actions artifacts. You need to be logged into GitHub to download them.

[Headless Portable Builds](https://github.com/bogdanvaduva/bSCADA/actions/workflows/headless_packaging.yml)

Click on the latest workflow run, scroll down to "Artifacts", and download the appropriate file for your platform:

- **Linux**: `fuxa-headless-linux-x64` (or `fuxa-headless-linux-arm64` for ARM devices)
- **Windows**: `fuxa-headless-win-x64.exe`
- **macOS**: `fuxa-headless-macos-x64` (or `fuxa-headless-macos-arm64` for Apple Silicon)

### Running Headless Binaries

#### Linux
1. Download the Linux binary (e.g., `fuxa-headless-linux-x64`).
2. Make it executable: `chmod +x fuxa-headless-linux-x64`
3. Run: `./fuxa-headless-linux-x64`
4. Access via web browser at `http://localhost:1881` (or the device's IP:1881)

#### Windows
1. Download the Windows executable (e.g., `fuxa-headless-win-x64.exe`).
2. Double-click the `.exe` file to run.
3. Access via web browser at `http://localhost:1881`

#### macOS
1. Download the macOS binary (e.g., `fuxa-headless-macos-x64`).
2. Make it executable: `chmod +x fuxa-headless-macos-x64`
3. Run: `./fuxa-headless-macos-x64`
4. Access via web browser at `http://localhost:1881`

### Headless Features
- **Self-contained**: No external dependencies or installations required.
- **Data persistence**: User data is stored in `~/.fuxa-headless-data` on the host system.
- **Cross-platform**: Runs on Windows, macOS, and Linux (including ARM architectures).
- **Industrial protocols**: Full support for Modbus, OPC-UA, MQTT, Siemens S7, and more.
- **Web interface**: Access the full bSCADA editor and dashboards via any web browser.

### Troubleshooting
- Ensure port 1881 is available and not blocked by firewalls.
- For embedded devices, check system resources (RAM, CPU) as bSCADA uses Node.js runtime.
- Logs are available in the user data directory (`~/.fuxa-headless-data/logs`).

**Access with Web browser once installed non Electron Install**

Once you have finished one of the install processes you can access the bSCADA UI via default port 1881 and the web server IP address either localhost or the IP of the Host machine, first try localhost:1881 or host machine IP:1881

**Docker Compose** (second option)

Install Docker
```
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh ./get-docker.sh
```
```
cd
mkdir -p docker/bscada
cd docker/bscada
sudo nano docker-compose.yml
```

Enter this into compose file:
```
version: '3.5'

services:
    bscada:
        image: ghcr.io/bogdanvaduva/bscada:latest
        network_mode: "host"
        volumes:
            - ./bscada_appdata:/usr/src/app/FUXA/server/_appdata
            - ./bscada_db:/usr/src/app/FUXA/server/_db
            - ./bscada_logs:/usr/src/app/FUXA/server/_logs
        environment:
            - TZ=America/New_York
        restart: always
```
The bSCADA image is `ghcr.io/bogdanvaduva/bscada` (tags `latest`, `X.Y.Z` and `X.Y` of each release). It keeps the
folders of the FUXA image (`/usr/src/app/FUXA/...`), so a compose file that used `frangoteam/fuxa` keeps its volumes
and data when only `image:` is changed. The `frangoteam/fuxa` image is upstream FUXA, without bSCADA's features.

Note: This Compose file uses host network mode see [Docker Networks](https://docs.docker.com/engine/network/) for more details, host allows the docker container to be on the same networks as the host machine. Works best for direct access to PLCs/Databases etc but there are some limitations, it only works on Linux based systems, if you need to run on Windows you will need to use bridge network mode.

`network_mode: "bridge"`

Start Docker Compose

`sudo docker compose up -d`

**Docker** (third option)
```
docker pull ghcr.io/bogdanvaduva/bscada:latest
docker run -d -p 1881:1881 ghcr.io/bogdanvaduva/bscada:latest
```
Persistent storage of application data (project), daq (tags history), logs and resources images
```
docker run -d -p 1881:1881 -v bscada_appdata:/usr/src/app/FUXA/server/_appdata -v bscada_db:/usr/src/app/FUXA/server/_db -v bscada_logs:/usr/src/app/FUXA/server/_logs -v bscada_shapes:/usr/src/app/FUXA/client/assets/lib/svgeditor/shapes -v bscada_images:/usr/src/app/FUXA/server/_images ghcr.io/bogdanvaduva/bscada:latest
```
**Build Custom Docker Image from Source** (fourth option)

The `Dockerfile` builds the client and the server from the source next to it, so build it from the root of a
checkout (the Dockerfile on its own is not enough). Use the branch or commit you want to build:
```
git clone https://github.com/bogdanvaduva/bSCADA.git
cd bSCADA
docker build -t bscada-custom-image-name .
```
Add `--no-cache` to rebuild every step (for example after a change to the ODBC drivers or the Node-RED version). Build
arguments:

| Argument | Default | What |
|---|---|---|
| `INSTALL_ODBC` | `true` | ODBC libraries and drivers (MariaDB/MySQL, PostgreSQL, SQLite, SQL Server). `false` gives a smaller image without the ODBC device. |
| `NODE_SNAP` | `false` | `true` installs `node-snap7` for Siemens S7 PLCs. |
| `NODE_RED_VERSION` | `4` | Node-RED version preinstalled in the image. |

For example `docker build -t bscada-custom-image-name --build-arg NODE_SNAP=true --build-arg INSTALL_ODBC=false .`

The build does not need Node on the machine, only Docker; it takes several minutes. The image has the version already
in `server/package.json` (the `.git` folder is not sent to the build). Run it like the published image:
```
docker run -d -p 1881:1881 -v bscada_appdata:/usr/src/app/FUXA/server/_appdata -v bscada_db:/usr/src/app/FUXA/server/_db bscada-custom-image-name
```
or use it in a compose file, for example:

```
version: '3.5'

services:
    bscada:
        image: bscada-custom-image-name
        network_mode: "host"
        volumes:
            - ./bscada_appdata:/usr/src/app/FUXA/server/_appdata
            - ./bscada_db:/usr/src/app/FUXA/server/_db
            - ./bscada_logs:/usr/src/app/FUXA/server/_logs
        environment:
            - TZ=America/New_York
        restart: always
```

To use the image on another machine without a registry (for example one without internet access), save it to a
file, copy the file and load it there:
```
docker save -o bscada-custom-image-name.tar bscada-custom-image-name
docker load -i bscada-custom-image-name.tar
```
The file is 1–2 GB; `docker save bscada-custom-image-name | gzip > bscada-custom-image-name.tar.gz` makes it
smaller, and `docker load -i` takes the `.tar.gz` too. After `docker load` the image has the same name and runs with
the commands above. The image is built for the processor of the machine that built it (usually x86-64): for an ARM
machine such as a Raspberry Pi build it with `docker buildx build --platform linux/arm64 -t bscada-custom-image-name --load .`
or on the ARM machine itself.

**Installing with Node and NPM**

You need to have installed [Node](https://nodejs.org/en/about/previous-releases) Version 22.

bSCADA is not published to npm. The npm packages `@frangoteam/fuxa` and `@frangoteam/fuxa-min` are upstream FUXA,
without bSCADA's features: install bSCADA from a release or from source (below), the desktop or headless builds or
Docker.

**Latest Release** (fifth option)

[Download the latest release](https://github.com/bogdanvaduva/bSCADA/releases) and unpack it

**WARNING** In Linux, installing native dependencies could be challenging. If you don't intend to communicate with Siemens PLCs via S7, you can remove the node-snap7 library from the server/package.json

```
cd ./server
npm install
npm start
```

**Open up a browser (better Chrome) and navigate to http://localhost:1881**


**Setting up as an HMI** ( Linux Only )

This has only been tested on linux, but some of the steps may work on Windows
 
We will use electron instead of a web browser, as it's not bloated and works well with Touch Screens ( can disable right click menu etc )

The app is only accessing the already running bSCADA web server 

`sudo apt-get update`

`curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -`

`sudo apt-get install -y nodejs`


Verify the installation by checking the versions of Node.js and npm:

`node -v`

`npm -v`

`sudo npm install -g electron --unsafe-perm=true --allow-root`

```
cd /opt 
sudo mkdir electron
cd electron
sudo mkdir bscada-electron
cd bscada-electron
```

`sudo npm init -y`

`sudo npm install electron --save-dev`

`sudo nano main.js`

```
const { app, BrowserWindow } = require('electron');

function createWindow() {
  const win = new BrowserWindow({
    //width: 800,
    //height: 600,
    fullscreen: true, // Enable full-screen mode
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    }
  });

  win.loadURL('http://localhost:1881'); // Replace with your web server URL
}

app.whenReady().then(createWindow);
```

`sudo nano package.json`

```
{
  "name": "bscada-electron",
  "version": "1.0.0",
  "main": "main.js",
  "scripts": {
    "start": "electron ."
  },
  "description": "",
  "devDependencies": {
    "electron": "^31.3.1"
  }
}
```

Start the app from within the directory to test

`npm start`

Setup auto startup using a system service and a script

`sudo nano /opt/bscada-electron-startup.sh`

```
#!/bin/bash
cd /opt/electron/bscada-electron
npm start
```

`sudo chmod +x /opt/bscada-electron-startup.sh`

`systemctl edit --user --force --full bscada-electron-startup.service`

```
[Unit]
Description=Start bSCADA Electron Script
After=default.target
[Service]
ExecStart=/opt/bscada-electron-startup.sh
[Install]
WantedBy=default.target
```

`systemctl enable --user bscada-electron-startup.service` 

### Under a reverse proxy

bSCADA can be served from a sub-folder of a domain, e.g. `https://foo.bar/bscada/`. Set the base path with one of (in order of priority):

- the command line option `--basePath /bscada`
- the environment variable `BASE_PATH=/bscada`
- `basePath: '/bscada'` in `_appdata/settings.js`

The leading slash is optional and a trailing slash is ignored. Everything is then served below the base path: the application, `/api`, `/socket.io`, `/resources`, `/_images`, `/_widgets`, `/snapshots`, `/api-docs`, Node-RED (`/nodered`, `/dashboard`) and the proxies of `settings.proxies`. A request to `/` is redirected to `/bscada/`. No rebuild of the client is needed: the `<base href>` of `index.html` is set by the server at startup.

The reverse proxy must forward the path **unchanged** (do not strip `/bscada`) and pass the WebSocket upgrade, e.g. with nginx:

```nginx
location /bscada/ {
    proxy_pass http://127.0.0.1:1881;          # no trailing slash: keep the /bscada prefix
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

or with Apache (`mod_proxy`, `mod_proxy_http`, `mod_proxy_wstunnel`):

```apache
ProxyPass        /bscada/socket.io/ ws://127.0.0.1:1881/bscada/socket.io/
ProxyPass        /bscada/ http://127.0.0.1:1881/bscada/
ProxyPassReverse /bscada/ http://127.0.0.1:1881/bscada/
```

With Docker: `docker run -d -p 1881:1881 -e BASE_PATH=/bscada ghcr.io/bogdanvaduva/bscada:latest`
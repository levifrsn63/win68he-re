---
slug: /development
sidebar_label: Fork and build
---

# Fork and build

## Fork the project

1. Open the [GitHub repository](https://github.com/levifrsn63/win68he-re) and choose **Fork**. Replace `YOUR-USERNAME` below with your GitHub username.
2. Clone the fork, initialize the firmware dependencies and add the original repository as `upstream`.

```sh
git clone --recurse-submodules https://github.com/YOUR-USERNAME/win68he-re.git
cd win68he-re
git remote add upstream https://github.com/levifrsn63/win68he-re.git
git switch -c my-change
```

3. Make and test your changes. Push the branch to your fork and open a pull request when you want to contribute upstream.

```sh
git push -u origin my-change
```

## Run locally

Use Node.js 24 and npm. Run the configurator and docs in separate terminals.

```sh
npm --prefix webui ci
npm --prefix webui run dev
```

The configurator opens at `http://localhost:5168`. Add `?demo` to exercise its UI without hardware.

```sh
npm --prefix documentation ci
npm --prefix documentation start
```

Open `http://localhost:3000/documentation/`. Set `CONFIGURATOR_URL=http://localhost:5168` in the docs process environment to point the Configurator link at your local app.

## Build and deploy a fork

```sh
npm --prefix webui run build
npm --prefix documentation run build -- --out-dir ../webui/dist/documentation
npm --prefix webui run preview
```

Import the fork into Vercel with the repository root as the project root. The checked-in `vercel.json` installs both sites and publishes them together. Set `CONFIGURATOR_URL` to your production origin and `DOCS_REPOSITORY` to your fork's GitHub URL to update the docs navigation and edit links.

For a separate Community feed, update the repository and Issues API URLs in `webui/src/community.ts` and enable Issues on your fork. Otherwise the app reads the upstream Community feed.

## Source layout

| Path | What it contains |
| --- | --- |
| `firmware/src/` | ARM firmware, Hall input, HID reports, settings, lighting and the script VM |
| `webui/src/` | Configurator UI, WebHID client, browser flashing and script compiler |
| `docs/` | Documentation Markdown, physical keyboard layout and sensor map |
| `documentation/` | Docusaurus Classic config, navigation and theme |
| `tools/` | Keymap generation, updater and hardware research tools |

See [Install and restore](FIRMWARE.md#build) for the ARM toolchain and firmware build. If you publish your own custom firmware, verify its target and test the image with the updater preflight before release. The bundled browser image and checksum must be updated together. AULA's firmware and web assets under `vendor/` are excluded from the public repository. Review the licensing terms of dependencies before redistributing a fork.

## Contribute to the docs

Edit the Markdown under `docs/`. Add new pages to the sidebar in `documentation/sidebars.js` and link to Markdown files so the build can check the links. For protocol and hardware work, start with the [hardware notes](NOTES.md).

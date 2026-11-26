# WIN68 HE web configurator

React and WebHID configurator for the custom WIN68 HE firmware. Use Chrome or Edge over HTTPS or localhost. Demo mode works without a keyboard.

```sh
npm --prefix webui ci
npm --prefix webui run dev
npm --prefix webui run build
```

Open [localhost](http://localhost:5168) or [demo mode](http://localhost:5168/?demo). Configuration changes apply live and save after a short delay. Scripts have their own **Save to keyboard** action.

## Vercel

Import the repository with the project root set to the repository root. The [Vercel config](../vercel.json) builds the configurator and documentation together, then publishes `webui/dist`. Keeping the root at the repository level includes the shared keyboard layout in `docs/layout.json`. The same configuration works with `vercel deploy --prod` from the repository root.

See the [scripting guide](../docs/SCRIPTING.md) and [firmware updater](../docs/FIRMWARE.md).

See the [development guide](../docs/DEVELOPMENT.md) to run the documentation site locally.

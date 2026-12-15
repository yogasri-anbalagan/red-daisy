# Red daisy: "I love you" in every language

A 3D particle animation. About 22,000 "I love you" sentences fly out of horizontal text streaks and form a red daisy, then the camera swoops in. Plain HTML and JavaScript with Three.js (included in `vendor/`), so there is no build step.

## Run in GitHub Codespaces
1. Create a new GitHub repo and push this folder to it.
2. On the repo page click **Code, Codespaces, Create codespace on main**.
3. The dev container starts a server on port 3000 and opens the preview. If it doesn't, open the **Ports** tab and click the globe icon next to port 3000.

## Run locally
`npx http-server . -p 3000` and open http://localhost:3000 (ES modules need a server, so don't just double-click index.html).

## Customise (top of `main.js`)
- `count`: number of sentences
- `petals`: petals per layer
- `petalColors`, `centerColors`, `stemColor`: colours
- `assembleSeconds` / `totalSeconds`: timing

Edit `languages.js` to add or change phrases. For your own text (a name, a different phrase) replace the `text` values.

## Recording a Reel
Open the page, press F12, toggle device toolbar and pick a phone size (e.g. 390 x 844). Press **R** to restart, and screen-record. `?t=7.5` freezes the animation at a given second.

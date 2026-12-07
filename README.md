# WarmCheck

**No neighbor left in the cold.**

WarmCheck helps communities make sure no vulnerable person (older adults, people with disabilities, people living alone, people without heat) is forgotten during a winter storm. Volunteers and first responders see who still needs a check and mark people as checked. Everything updates live on every device.

Built for **Hackstead: Winterfest** (theme: Winter Emergency Services).

## What's inside

- **Home**: Storm Mode switch, live numbers, how it works
- **Add Person**: form with validation, saves to Firestore
- **Check List**: cards, search, filters, "Mark as Checked" with the volunteer's name
- **Responder View**: dark command center with only the people who still need a check, plus Call and Directions links
- **Safety Tips**: five emergency guides and a wind chill / frostbite calculator

Plain HTML, CSS and JavaScript. No build step. No login.

## Files

| File | What it does |
| --- | --- |
| `index.html` | All five screens |
| `styles.css` | Styling |
| `app.js` | App logic and Firestore code |
| `firebase-config.js` | Your Firebase settings (placeholders until you fill them in) |

## Setup

### 1. Create a Firebase project

1. Go to the [Firebase console](https://console.firebase.google.com) and click **Add project**.
2. In the project, click the web icon (**</>**) to add a **Web app**. Copy the `firebaseConfig` values it shows.

### 2. Turn on Firestore

1. In the left menu choose **Build > Firestore Database > Create database**.
2. Pick a location, then start in **test mode**.
3. Open the **Rules** tab, paste everything from the `firestore.rules` file in this repo, and click **Publish**.

These rules keep the app safer without a login: people can only be added with valid details, only the check fields can be changed later, and nobody can delete anyone. Anyone can still add fake people or tick boxes, so only use the real thing with a trusted group. If the app stops saving after you publish them, tell whoever built it, or temporarily switch back to test mode rules.

### 3. Add your config

Open `firebase-config.js` and replace each `YOUR_...` placeholder with your values.

Optional: set `coordinatorPin` in `firebase-config.js` so only people who know the PIN can switch Storm Mode. It only stops casual button pressing, since the PIN is visible in the page source.

### 4. Run it

Any static server works. For example:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Open it on two devices (or two tabs) and mark someone as checked to see it update live.

Tip: open the site with `?demo` on the end (for example `http://localhost:8000/?demo`) and click **Load demo data** on the Home screen to add six fake people. The button stays hidden for normal visitors.

### 5. Deploy to Vercel

1. Push this folder to GitHub.
2. On [vercel.com](https://vercel.com), choose **Add New > Project** and import the repo.
3. Leave the framework as **Other**, with no build command and no output directory, then click **Deploy**.

Or from the command line:

```bash
npx vercel --prod
```

## Demo mode

If `firebase-config.js` still has the placeholders, WarmCheck runs in **demo mode**. Everything works, but data is saved only in your own browser. A note in the footer tells you which mode you are in.

## How the data is stored

- `people` collection: one document per person (`name`, `address`, `phone`, `notes`, `needs`, `risk`, `checked`, `checkedAt`, `checkedBy`, `createdAt`)
- `settings/storm`: `{ active: true | false }` for Storm Mode

Turning Storm Mode on resets everyone to "not checked" (up to 500 people at once).

## Notes

- Wind chill uses the U.S. National Weather Service and Environment Canada formulas. Frostbite times are approximate.
- This app is a helper, not a replacement for 911. In an emergency, call 911.

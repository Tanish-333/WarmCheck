# WarmCheck

**No neighbor left in the cold.**

WarmCheck helps communities make sure no vulnerable person (older adults, people with disabilities, people living alone, people without heat) is forgotten during a winter storm. Volunteers and first responders see who still needs a check and mark people as checked. Everything updates live on every device.

Built for **Hackstead: Winterfest** (theme: Winter Emergency Services).

## What's inside

- **Home**: Storm Mode switch, live numbers, how it works
- **Add Person**: form with validation, saves to Firestore
- **Check List**: cards, search, filters, "Mark as Checked" with the volunteer's name
- **Responder View**: dark command center with only the people who still need a check, plus Call and Directions links, the nearest warm place, and a "Text everyone not checked" button
- **Live Map**: every person as a pin coloured by risk (green once checked), warm places nearby, and a "Find the closest person who needs a check" button
- **Safety Tips**: five emergency guides and a wind chill / frostbite calculator
- **Storm alerts**: live Environment Canada weather alerts for your area, with a one-tap "Turn on Storm Mode"
- **Text check-in**: WarmCheck texts people "Reply YES if you're safe, or HELP if you need someone." A YES turns their card green live. A HELP puts them at the top of every list.

Plain HTML, CSS and JavaScript. No build step. No login. The text check-in and the alerts use three small server functions in `api/` that Vercel runs for free.

## Files

| File | What it does |
| --- | --- |
| `index.html` | All five screens |
| `styles.css` | Styling |
| `app.js` | App logic and Firestore code |
| `features.js` | Live Map, warm places, storm alerts, text check-in |
| `firebase-config.js` | Your Firebase settings, plus your area and official warming centres |
| `api/send-checkins.js` | Sends the check-in texts (needs the coordinator key) |
| `api/sms.js` | Receives text replies from Twilio and updates the list |
| `api/alerts.js` | Fetches Environment Canada alerts for the page |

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


### 5. Deploy to Vercel

1. Push this folder to GitHub.
2. On [vercel.com](https://vercel.com), choose **Add New > Project** and import the repo.
3. Leave the framework as **Other**, with no build command and no output directory, then click **Deploy**.

Or from the command line:

```bash
npx vercel --prod
```

### 6. Set your area and warming centres

In `firebase-config.js`, `warmcheckSettings.area` is where the map starts and where weather alerts are checked (Kitchener-Waterloo by default). Add your city's official warming centres to `warmingCentres` so they show on the map as solid orange squares. Libraries and community centres from OpenStreetMap show as light orange squares marked "call ahead".

### 7. Turn on text check-in (optional)

1. Make a [Twilio](https://www.twilio.com) account and get a phone number. A trial account can only text numbers you have verified in Twilio, which is fine for a demo. After the trial, each text costs money.
2. In Vercel, open your project > **Settings > Environment Variables** and add:

| Name | Value |
| --- | --- |
| `TWILIO_ACCOUNT_SID` | From the Twilio console |
| `TWILIO_AUTH_TOKEN` | From the Twilio console |
| `TWILIO_FROM_NUMBER` | Your Twilio number, like `+15195550123` |
| `COORDINATOR_KEY` | A long password you make up. Only coordinators get it. |
| `FIREBASE_PROJECT_ID` | Same as `projectId` in `firebase-config.js` |
| `FIREBASE_API_KEY` | Same as `apiKey` in `firebase-config.js` |

3. Redeploy.
4. In Twilio, open your phone number > **Messaging** > "A message comes in", choose **Webhook**, enter `https://YOUR-SITE.vercel.app/api/sms` and **HTTP POST**, then save.
5. Make sure you published the newest `firestore.rules` (step 2), since replies save new fields.

Now press **Text everyone not checked** in the Responder View. Reply YES from one phone and watch that card turn green on every screen.

### Demo tips

- Add `?demoAlert=1` to the address (for example `https://YOUR-SITE.vercel.app/?demoAlert=1`) to show a practice weather alert, even on a sunny day.
- Open the Live Map on a laptop and the Check List on a phone side by side, then mark someone as checked.

## Demo mode

If `firebase-config.js` still has the placeholders, WarmCheck runs in **demo mode**. Everything works, but data is saved only in your own browser. A note in the footer tells you which mode you are in.

## How the data is stored

- `people` collection: one document per person (`name`, `address`, `phone`, `notes`, `needs`, `risk`, `checked`, `checkedAt`, `checkedBy`, `createdAt`), plus `lat`/`lng` once the address is found on the map and `textStatus`/`textAt`/`textReply` for text check-in
- `settings/storm`: `{ active: true | false }` for Storm Mode

Turning Storm Mode on resets everyone to "not checked" (up to 500 people at once).

## Notes

- Addresses are placed on the map with OpenStreetMap's free Nominatim service, one per second, and saved so each address is looked up once.
- Weather alerts come from Environment Canada's open data (api.weather.gc.ca) and refresh every 10 minutes.
- Wind chill uses the U.S. National Weather Service and Environment Canada formulas. Frostbite times are approximate.
- This app is a helper, not a replacement for 911. In an emergency, call 911.

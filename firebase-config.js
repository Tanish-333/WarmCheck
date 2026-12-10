/*
 * Firebase configuration for WarmCheck.
 *
 * 1. Create a project at https://console.firebase.google.com
 * 2. Add a Web app (the </> icon) and copy its config here.
 * 3. Create a Firestore database (see README.md).
 *
 * While these placeholders are unchanged, WarmCheck runs in "demo mode":
 * data is saved only in this browser (localStorage), so you can still try everything.
 */
const firebaseConfig = {
  apiKey: "AIzaSyBKJ3qU_CRbk-0O-58RwYwXlr88W3RDnmM",
  authDomain: "warmcheck.firebaseapp.com",
  projectId: "warmcheck",
  storageBucket: "warmcheck.firebasestorage.app",
  messagingSenderId: "224932543323",
  appId: "1:224932543323:web:24d29d8a78d0b5e9b7f87e",
  measurementId: "G-6VX8CDGN33"
};

/*
 * Optional coordinator PIN for Storm Mode.
 * Leave it as "" for no PIN. If you set one (for example "4821"), people must type it
 * before they can switch Storm Mode on or off.
 * Note: this only stops casual button pressing. The PIN is visible to anyone who opens
 * the page source, so it is not real security.
 */
const coordinatorPin = "1234";

/*
 * Map, weather alerts and warm places.
 * - area: the middle of the community you cover. The map starts here, and Environment Canada
 *   alerts are checked for this spot.
 * - warmingCentres: official warming centres your city has opened. They show on the map and
 *   in the Responder View as "Official warming centre". Example:
 *     { name: 'Example Community Centre', address: '123 Main St', lat: 43.45, lng: -80.49, hours: 'Open 24/7 during the alert' }
 *   Libraries and community centres from OpenStreetMap are shown too, marked "call ahead".
 */
const warmcheckSettings = {
  area: { name: 'Kitchener-Waterloo', lat: 43.4516, lng: -80.4925 },
  warmingCentres: []
};

# Falcon (fll-red-eared-slider)
Three web apps for our FIRST LEGO League invasive species project. They find invasive plants and animals, starting with red-eared sliders.

- `index.html` - home page: set up first (where the apps keep their things), then pick an app: This browser (shared inside one browser) or Google Drive (the helper link and passcode).
- `teach.html` - **Falcon Teach**: make groups, add photos, train a brain, quiz it, and save it to the Brain folder in Google Drive.
- `eye.html` - **Falcon Eye**: the robot's camera. It takes a photo on a timer and sends it, with the time and place, to the Unprocessed Photos folder.
- `hub.html` - **Falcon Hub**: home base. It checks each photo with the newest brain, raises the alarm, logs it in the Google Sheet, and shows a map, photos and counts.
- `guide.html` - User guide: how it works, and grown-up setup.
- `robot-helper.gs` - the Google Apps Script that lives in our Google Sheet. It keeps the Brain and Sightings folders in Drive (with Unprocessed Photos, Processed Photos - Invasive and Processed Photos - Native inside Sightings), writes the log, and sends limited alert emails. Other cameras (like an ESP32 board) can send photos to it too.
- `falcon-common.js`, `falcon-brain.js` - code the apps share.
- `starter-brain/` - a ready-made image model (MobileNet). Falcon Teach builds on it.
- `tf.min.js` - TensorFlow.js, which runs the AI in the browser.

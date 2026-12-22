# Falcon Eye (fll-red-eared-slider)
A phone web app for our FIRST LEGO League robot. It takes pictures on a timer, finds invasive plants and animals (starting with red-eared sliders), and sends an email to the alert address set in the app when it finds one. The team can teach it new species with their own photos in the Teach tab.

## What's in this folder

- `index.html` - the app (Eyes, Brain, Teach, Alarm, Logbook, History). Open the Team guide tab for how it works.
- `starter-brain/` - a ready-made image model (MobileNet). It is our first try, and the Teach tab builds on it.
- `robot-helper.gs` - the Google Apps Script that writes to our Google Sheet and sends limited alert emails.
- `tf.min.js` - TensorFlow.js, which runs the AI brain inside the phone's browser.

# fll-red-eared-slider
An app to periodically take pictures, process them, find the presence of red eared sliders, and send an email to the alert address set in the app if a red-eared slider or another invasive species the team trains was found.

## What's in this folder

- `index.html` - the app (Eyes, Brain, Alarm, Logbook, History). Open the Team guide tab for how it works.
- `starter-brain/` - a ready-made image model (MobileNet) used as our first try.
- `robot-helper.gs` - the Google Apps Script that writes to our Google Sheet and sends limited alert emails.
- `tf.min.js` - TensorFlow.js, which runs the AI brain inside the phone's browser.

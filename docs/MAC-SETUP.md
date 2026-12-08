# Mac setup: first live try-out

This takes about 20 minutes, once. You type commands into the **Terminal** app: open it from Spotlight (Command-Space, type "Terminal", press Return). Paste each grey box into Terminal and press Return, one box at a time.

## 1. Install the tools

**Homebrew** is the standard installer for Mac tools. Skip this box if you already have it.

```
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

It asks for your Mac password (typing won't show on screen, which is normal). When it finishes, it may show two or three lines starting with `echo` under "Next steps". Paste those too.

Then install Node, ffmpeg (the audio recorder), BlackHole (a free virtual audio cable) and the GitHub tool:

```
brew install node ffmpeg blackhole-2ch gh
```

**Restart the Mac** after this, so BlackHole shows up as an audio device.

## 2. Let the tool hear the deposition app

BlackHole carries the deposition app's sound into the tool. You still need to hear it yourself, so you'll make one combined output that plays to both your speakers and BlackHole.

1. Open **Audio MIDI Setup** (Spotlight, type "Audio MIDI Setup").
2. Click the **+** at the bottom left and choose **Create Multi-Output Device**.
3. On the right, tick **your headphones or speakers** first, then **BlackHole 2ch**.
4. If your headphones are listed, set them as the **Primary Device** and tick **Drift Correction** for BlackHole.
5. Double-click the name "Multi-Output Device" and rename it **Depo Output**.

Then, **in the deposition app** (Zoom, Teams, Webex or the court reporter's platform), set the **Speaker / Output** to **Depo Output**. Leave its microphone as your usual mic.

> Only switch to Depo Output when you use the tool. Afterwards, set your speaker back to normal in the app or under System Settings > Sound.

## 3. Get the code

```
gh auth login
```

Choose **GitHub.com**, then **HTTPS**, then **Login with a web browser**, and follow the prompts.

```
cd ~ && gh repo clone PWilkins-focusfirst/live-depo-assistant && cd live-depo-assistant && npm install
```

## 4. Save your Deepgram key (once)

```
npm run depo -- setup-keys
```

Paste the key when asked and press Return. It asks twice. The key won't show on screen, and it's stored in your Mac Keychain, not in any file.

## 5. Find your devices

```
npm run depo -- devices
```

You'll see a numbered list. Note the number for **your microphone** (often `0`), and look for **"BlackHole 2ch"**.

## 6. Try it

Start a test call (or play a YouTube video of a deposition through Depo Output), then run:

```
npm run depo -- live --mic 0 --remote "BlackHole 2ch"
```

The first time, the Mac asks whether **Terminal** may use the microphone. Click **Allow**. If you missed it, go to System Settings > Privacy & Security > Microphone, turn Terminal on, and run the command again.

You'll see lines like:

```
[00:00:12] Your mic · voice 1: You were driving the truck on March 3rd, correct?
[00:00:15] Deposition app · voice 1: Yes.
```

Press **Control-C** to stop.

To help it spell names and terms, add them:

```
npm run depo -- live --mic 0 --remote "BlackHole 2ch" --vocab "Marsh,Peterbilt,Dr. Okafor"
```

## Coming back later

```
cd ~/live-depo-assistant && git pull && npm install
```

## If something goes wrong

| What you see | What to do |
|---|---|
| `No Deepgram key saved yet` | Run step 4 again. |
| Nothing appears from the deposition app | Check the app's speaker is set to **Depo Output**, and that BlackHole is ticked in Audio MIDI Setup. |
| Nothing appears from your mic | Check the microphone permission for Terminal (step 6), and the mic number from step 5. |
| `Could not start audio capture (is ffmpeg installed?)` | Run `brew install ffmpeg`. |
| You can't hear the call | In Audio MIDI Setup, make sure your headphones or speakers are ticked in Depo Output. |

**Before any real deposition:** check consent and local rules for recording in that jurisdiction. The court reporter's transcript remains the official record.

# Mac setup: first live try-out

This takes about 20 minutes, once. After that you open the app like any other. For the setup, you type commands into the **Terminal** app: open it from Spotlight (Command-Space, type "Terminal", press Return). Paste each grey box into Terminal and press Return, one box at a time.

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

## 5. Install the app

```
cd ~/live-depo-assistant && npm run install-app
```

This builds **Live Deposition Assistant**, puts it in your Applications folder and opens it. You're done with Terminal.

## 6. Try it

1. Put on your headphones, so your mic doesn't pick up the other side.
2. Open **Live Deposition Assistant** from Applications (or Spotlight).
3. Check that **Your mic** shows your microphone and **Deposition app** shows **BlackHole 2ch**. The app remembers your choice.
4. Add any names or terms you want spelled correctly, separated by commas. These aren't saved, so add them each time.
5. Start a test call, or play a YouTube video of a deposition through Depo Output.
6. Press **Start listening**. The first time, the Mac asks whether the app may use the microphone. Click **Allow**.

Words appear in grey as they're spoken and turn solid when the speaker finishes. The two bars at the top move with the sound from each side. If one side is silent, a yellow message tells you what to check.

Press **Stop** when you're finished. **The transcript isn't saved.** To keep it, select the text and copy it before you close the window.

## Getting a new version

Paste this into Terminal. If the app is open, it asks before closing it:

```
cd ~/live-depo-assistant && git pull && npm install && npm run install-app
```

The Mac will ask about the microphone again. That's expected after each update.

## Without the app

The same thing runs in Terminal, which helps with troubleshooting:

```
npm run depo -- devices
npm run depo -- live --mic "MacBook Air Microphone" --remote "BlackHole 2ch" --vocab "Marsh,Peterbilt"
```

Press **Control-C** to stop.

## If something goes wrong

| What you see | What to do |
|---|---|
| `No Deepgram key is saved on this Mac` | Run step 4 again, then reopen the app. |
| Nothing appears from the deposition app | Check the app's speaker is set to **Depo Output**, and that BlackHole is ticked in Audio MIDI Setup. |
| Nothing appears from your mic | Check that the right mic is chosen. Then go to System Settings > Privacy & Security > Microphone and turn on Live Deposition Assistant. |
| The app is stuck and won't respond | Press Command-Option-Escape, choose Live Deposition Assistant and click **Force Quit**, then open it again. |
| The audio recorder (ffmpeg) isn't installed | Run `brew install ffmpeg`. |
| The same words appear on both sides | Your mic is picking up your speakers. Wear headphones. |
| You can't hear the call | In Audio MIDI Setup, make sure your headphones or speakers are ticked in Depo Output. |

**Before any real deposition:** check consent and local rules for recording in that jurisdiction. The court reporter's transcript remains the official record.

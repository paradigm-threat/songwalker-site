/* Browser routing shared by Music pages and the TV package. */
(function (root) {
  "use strict";

  const storageKey = "ct-music-output";
  const media = root.navigator?.mediaDevices;
  const Context = root.AudioContext || root.webkitAudioContext;
  const allowed = root.isSecureContext && root.HTMLMediaElement?.prototype.setSinkId &&
    (!Context || Context.prototype.setSinkId);
  const targets = new Set();
  let output = "";
  let devices = [];
  let changing = Promise.resolve();
  let refreshed = false;

  async function outputs() {
    if (!allowed || !media?.enumerateDevices) return [];
    return (await media.enumerateDevices()).filter(device => device.kind === "audiooutput" &&
      device.deviceId && device.deviceId !== "default" && device.label);
  }

  function select(id, remember) {
    const change = changing.then(async () => {
      const previous = output;
      output = id;
      const snapshot = [...targets];
      const results = await Promise.allSettled(snapshot.map(async target => target.setSinkId(id)));
      if (results.some(result => result.status === "rejected")) {
        output = previous;
        await Promise.allSettled([...targets].map(async target => target.setSinkId(previous)));
        throw new Error("This browser could not switch the playback output.");
      }
      if (remember) {
        try { root.localStorage.setItem(storageKey, id); } catch (_) {}
      }
    });
    changing = change.catch(() => {});
    return change;
  }

  async function refresh() {
    devices = await outputs();
    if (!refreshed) {
      refreshed = true;
      let saved = "";
      try { saved = root.localStorage.getItem(storageKey) || ""; } catch (_) {}
      if (devices.some(device => device.deviceId === saved)) await select(saved, false);
    } else if (output && !devices.some(device => device.deviceId === output)) {
      await select("", false);
    }
  }

  function add(target) {
    if (!allowed || typeof target.setSinkId !== "function") return Promise.resolve();
    targets.add(target);
    return changing.then(() => {
      if (targets.has(target) && output) return target.setSinkId(output);
    }).catch(() => {});
  }

  function remove(target) {
    targets.delete(target);
  }

  function mount(section, tv) {
    if (!section) return;
    const doc = section.ownerDocument;
    const heading = doc.createElement("h3");
    heading.textContent = "Audio output";
    const status = doc.createElement("p");
    status.setAttribute("role", "status");
    section.append(heading, status);
    if (tv || !allowed) {
      status.textContent = tv ? "Managed by TV. Open Settings → Sound → Sound Out." :
        "Managed by your device. Use system sound settings to change the output.";
      return;
    }
    const picker = doc.createElement("select");
    picker.setAttribute("aria-label", "Playback device");
    function render() {
      const option = (id, label) => {
        const item = doc.createElement("option");
        item.value = id;
        item.textContent = label;
        return item;
      };
      picker.replaceChildren(option("", "System default"),
        ...devices.map(device => option(device.deviceId, device.label)));
      picker.value = output;
    }
    const update = () => refresh().then(render, () => {
      status.textContent = "Audio devices are unavailable.";
    });
    const onDeviceChange = () => {
      if (!section.isConnected) media.removeEventListener("devicechange", onDeviceChange);
      else update();
    };
    media?.addEventListener("devicechange", onDeviceChange);
    picker.onfocus = update;
    picker.onchange = async () => {
      try {
        await select(picker.value, true);
        status.textContent = "Playback output changed.";
      } catch (err) {
        status.textContent = err.message;
      }
      render();
    };
    section.insertBefore(picker, status);
    if (media?.selectAudioOutput) {
      const grant = doc.createElement("button");
      grant.type = "button";
      grant.textContent = "Choose another audio device";
      grant.onclick = async () => {
        try {
          const choice = await media.selectAudioOutput();
          await select(choice.deviceId, true);
          await update();
          status.textContent = "Playback output changed.";
        } catch (err) {
          if (err.name !== "NotAllowedError") status.textContent = "Could not select an audio device.";
        }
      };
      section.insertBefore(grant, status);
    }
    render();
    update();
  }

  root.ClevertreeMusicOutput = Object.freeze({ mount, add, remove });
})(typeof window !== "undefined" ? window : globalThis);

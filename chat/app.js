// Miva School Help chat box — minimal vanilla JS, plain text only.
// Rendering rule (hard constraint 1): all assistant and tool text is inserted
// with textContent (never innerHTML), so no HTML or markdown image can ever
// render. URLs become plain anchor elements. There is NO auto-fill anywhere:
// the user types every word themselves, including the literal yes.

const messages = document.getElementById("messages");
const form = document.getElementById("sendForm");
const input = document.getElementById("input");

// The wireframe has no theme control, so dark mode follows the saved choice,
// then the operating-system preference.
function applyTheme(theme) {
  const dark = theme === "dark";
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = dark ? "#111521" : "#f4f6fa";
}

const savedTheme = localStorage.getItem("school-help-theme");
const initialTheme = savedTheme === "light" || savedTheme === "dark"
  ? savedTheme
  : window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
applyTheme(initialTheme);

function addBubble(kind, text) {
  const div = document.createElement("div");
  div.className = `bubble ${kind}`;
  div.textContent = text;
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
  return div;
}

// URLs become plain links; everything else stays literal text.
function addAssistant(text) {
  const div = document.createElement("div");
  div.className = "bubble assistant";
  const parts = String(text).split(/(https?:\/\/[^\s<>"')\]]+)/g);
  for (const part of parts) {
    if (/^https?:\/\//.test(part)) {
      const a = document.createElement("a");
      a.href = part;
      a.textContent = part;
      a.target = "_blank";
      a.rel = "noreferrer noopener";
      div.appendChild(a);
    } else {
      div.appendChild(document.createTextNode(part));
    }
  }
  messages.appendChild(div);
  messages.scrollTop = messages.scrollHeight;
  return div;
}

function addPermission(payload) {
  const card = document.createElement("div");
  card.className = "permission";
  const h = document.createElement("h2");
  h.textContent = "Permission needed";
  card.appendChild(h);
  const p1 = document.createElement("p");
  p1.textContent = `The assistant wants to run: ${payload.action}`;
  card.appendChild(p1);
  const p2 = document.createElement("p");
  p2.textContent = `On: ${payload.resources.join(", ") || "*"}`;
  card.appendChild(p2);
  if (payload.message) {
    const p3 = document.createElement("p");
    p3.textContent = payload.message;
    card.appendChild(p3);
  }
  const actions = document.createElement("div");
  actions.className = "actions";

  const approve = document.createElement("button");
  approve.className = "approve";
  approve.textContent = "Approve once";
  const decline = document.createElement("button");
  decline.textContent = "Decline";

  const resolve = (decision) => {
    approve.disabled = true;
    decline.disabled = true;
    fetch("/permission", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestID: payload.requestID, decision }),
    }).catch(() => {
      addBubble("note", "Could not reach the bridge to send your choice.");
    });
    card.classList.add("resolved");
  };
  // Approve once: the one-time allow for THIS request only. Decline: reject.
  // There is deliberately no "always allow" control anywhere in this UI.
  approve.addEventListener("click", () => resolve("once"));
  decline.addEventListener("click", () => resolve("reject"));

  actions.appendChild(approve);
  actions.appendChild(decline);
  card.appendChild(actions);
  messages.appendChild(card);
  messages.scrollTop = messages.scrollHeight;
}

let streamBubble = null;

function handleEvent(msg) {
  switch (msg.type) {
    case "assistant-delta":
      if (!streamBubble) streamBubble = addAssistant("");
      streamBubble.textContent += msg.text;
      messages.scrollTop = messages.scrollHeight;
      break;
    case "assistant-done":
      streamBubble = null;
      setBusy(false);
      break;
    case "tool-status":
      addBubble("tool", msg.text);
      break;
    case "permission":
      addPermission(msg);
      break;
    case "permission-resolved":
      addBubble(
        "note",
        msg.reply === "reject"
          ? "You declined the tool call; nothing ran."
          : msg.reply === "once"
            ? "Approved once for that request only."
            : `Permission request resolved: ${msg.reply}`,
      );
      break;
    case "notice":
      streamBubble = null;
      setBusy(false);
      addBubble("note", msg.text);
      break;
    case "status":
      // No status line in the wireframe; connection state is visual only.
      break;
    default:
      break;
  }
}

function setBusy(busy) {
  input.disabled = busy;
  if (!busy) input.focus();
}

const source = new EventSource("/events");
source.onmessage = (e) => {
  try {
    handleEvent(JSON.parse(e.data));
  } catch {
    // ignore malformed frames
  }
};
source.onerror = () => {
  // EventSource reconnects on its own; the wireframe has no status line.
};

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  input.value = "";

  if (text === "/status") {
    addBubble("user", text);
    try {
      const res = await fetch("/status");
      const data = await res.json();
      addAssistant(data.text || "Status unavailable.");
    } catch {
      addBubble("note", "Could not fetch status.");
    }
    return;
  }

  addBubble("user", text);
  setBusy(true);
  try {
    const res = await fetch("/message", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      setBusy(false);
      addBubble("note", "The message could not be sent.");
    }
  } catch {
    setBusy(false);
    addBubble("note", "The bridge is not reachable.");
  }
});

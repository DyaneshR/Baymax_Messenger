const welcome = document.getElementById("welcome");
const delivery = document.getElementById("delivery");
const greeting = document.getElementById("greeting");
const subtitle = document.getElementById("subtitle");
const continueButton = document.getElementById("continueButton");
const greetingAudio = document.getElementById("narration");
const greetingTap = document.getElementById("greetingTap");
const companionVideo = document.getElementById("companionVideo");
const airPuffs = document.getElementById("airPuffs");
const handoffVideo = document.getElementById("handoffVideo");
let handoffTimer;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const guessForm = document.getElementById("guessForm");
const nickname = document.getElementById("nickname");
const checkButton = document.getElementById("checkButton");
const guessError = document.getElementById("guessError");
const letterHint = document.getElementById("letterHint");
const slots = document.querySelectorAll("#letters span");

function usesSeparateClip() {
    return welcome.dataset.pose === "hug" || welcome.dataset.pose === "offer";
}

function shouldPlayCompanion() {
    return !welcome.hidden && !usesSeparateClip() && !reducedMotion.matches;
}

function syncCompanionMotion() {
    if (shouldPlayCompanion()) {
        companionVideo.play().catch(() => { delete companionVideo.dataset.playing; });
    } else {
        companionVideo.pause();
        // Keep the current standing frame visible during the crossfade.
        if (!usesSeparateClip() || reducedMotion.matches) delete companionVideo.dataset.playing;
    }
}

companionVideo.addEventListener("playing", () => {
    if (!shouldPlayCompanion() || companionVideo.dataset.playing) return;
    if (hasTransparentCorner(companionVideo)) {
        companionVideo.dataset.playing = "true";
    } else {
        companionVideo.pause();
    }
});
companionVideo.addEventListener("error", () => { delete companionVideo.dataset.playing; });
reducedMotion.addEventListener("change", syncCompanionMotion);
const companionScene = new MutationObserver(syncCompanionMotion);
companionScene.observe(welcome, { attributes: true, attributeFilter: ["hidden", "data-pose"] });

function showHeldLetter() {
    if (welcome.hidden || welcome.dataset.pose !== "offer") return;
    window.clearTimeout(handoffTimer);
    handoffVideo.pause();
    welcome.dataset.handoff = "still";
}

handoffVideo.addEventListener("ended", showHeldLetter);
handoffVideo.addEventListener("error", showHeldLetter);
reducedMotion.addEventListener("change", () => {
    if (reducedMotion.matches) showHeldLetter();
});

async function playHandoff() {
    if (reducedMotion.matches) {
        showHeldLetter();
        return;
    }
    handoffTimer = window.setTimeout(showHeldLetter, 2400);
    try {
        await handoffVideo.play();
        if (welcome.hidden || welcome.dataset.pose !== "offer" || welcome.dataset.handoff === "still") return;
        if (hasTransparentCorner(handoffVideo)) {
            welcome.dataset.handoff = "video";
            window.clearTimeout(handoffTimer);
            // The finished pose is also reachable if playback stalls.
            handoffTimer = window.setTimeout(showHeldLetter, 8000);
        } else {
            showHeldLetter();
        }
    } catch {
        showHeldLetter();
    }
}

async function playGreeting() {
    if (welcome.dataset.pose !== "hello") return;
    try {
        await greetingAudio.play();
    } catch (error) {
        greetingTap.hidden = error.name !== "NotAllowedError" || welcome.dataset.pose !== "hello";
    }
}

greetingTap.addEventListener("click", playGreeting);
greetingAudio.addEventListener("playing", () => {
    if (!greetingTap.hidden && document.activeElement === greetingTap) continueButton.focus();
    greetingTap.hidden = true;
    if (!companionVideo.paused && companionVideo.readyState >= 1) companionVideo.currentTime = 0;
});
window.addEventListener("pagehide", () => {
    greetingAudio.pause();
    companionVideo.pause();
    handoffVideo.pause();
});
window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    syncCompanionMotion();
    showHeldLetter();
});

function say(heading, line) {
    greeting.textContent = heading;
    subtitle.textContent = line;
}

function startGuessing() {
    continueButton.hidden = true;
    guessForm.hidden = false;
    if (!reducedMotion.matches) handoffVideo.preload = "auto";
    letterHint.textContent = `The nickname has ${slots.length} letters.`;
    say("What’s your nickname?", "");
    if (window.matchMedia("(max-height: 600px), (pointer: coarse)").matches) {
        greeting.focus({ preventScroll: true });
    } else {
        nickname.focus({ preventScroll: true });
    }
}

function showClue(result) {
    slots.forEach((slot, i) => {
        slot.textContent = result.revealed[i] || "";
    });
    letterHint.textContent = `${slots.length} letters. Starts with ${result.revealed.split("").join(", ")}.`;
    const step = result.misses;
    const headings = ["A small leak.", "A little less air.", "I’ll think down here.", "Still here!"];
    const air = step < 3 ? String(step) : "flat";
    const lostAir = welcome.dataset.air !== air;
    welcome.dataset.air = air;
    if (lostAir && !reducedMotion.matches) {
        airPuffs.getAnimations().forEach((animation) => animation.cancel());
        airPuffs.animate([
            { opacity: 0, transform: "translate(-8%, 4%) scale(.65)" },
            { opacity: .85, offset: .25 },
            { opacity: 0, transform: "translate(30%, -24%) scale(1.12)" },
        ], { duration: 720, easing: "ease-out" });
    }
    say(headings[step - 1] || "Still here!", result.clue);
}

async function offerLetter(keepsakes, successLine) {
    const wasDeflated = Boolean(welcome.dataset.air);
    delete welcome.dataset.air;
    airPuffs.getAnimations().forEach((animation) => animation.cancel());
    if (keepsakes) {
        guessForm.hidden = true;
        showSealedLetter();
        return;
    }
    say("It’s you!", successLine || "I’ve been looking for you. This letter is yours.");
    if (wasDeflated && !reducedMotion.matches) {
        // Give the standing figure time to reinflate before the handoff clip.
        await new Promise((resolve) => window.setTimeout(resolve, 620));
    }
    guessForm.hidden = true;
    welcome.dataset.pose = "offer";
    playHandoff();
    continueButton.textContent = "Take the envelope";
    continueButton.hidden = false;
    continueButton.focus();
}

guessForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (checkButton.disabled || guessForm.hidden) return;
    const submitted = nickname.value;
    const name = submitted.trim();
    if (!name) {
        guessError.textContent = "Please enter a nickname.";
        nickname.focus();
        return;
    }

    guessError.textContent = "";
    delete welcome.dataset.reaction;
    checkButton.disabled = true;
    checkButton.textContent = "Checking…";
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    try {
        const response = await fetch("/guess", {
            signal: controller.signal,
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ round_id: guessForm.dataset.round, nickname: name })
        });
        if (response.status === 401) {
            guessError.textContent = "Your private session expired. Refresh to enter the invitation code again.";
            return;
        }
        if (response.status === 429) {
            guessError.textContent = "Give Baymax a minute, then try again.";
            return;
        }
        if (response.status === 410) {
            guessError.textContent = "This game expired. Refresh the page to start again.";
            return;
        }
        if (!response.ok) throw new Error("Guess unavailable");
        const result = await response.json();
        if (result.correct) {
            await offerLetter(result.keepsakes, result.success_line);
        } else if (result.near_miss) {
            welcome.dataset.reaction = "listening";
            say("So close!", result.clue);
        } else {
            showClue(result);
            if (nickname.value === submitted && document.activeElement === nickname) {
                nickname.select();
            }
        }
    } catch {
        guessError.textContent = controller.signal.aborted
            ? "That check took too long. Tap Check to try again."
            : "I couldn’t check that. Please try again.";
    } finally {
        window.clearTimeout(timeout);
        checkButton.disabled = false;
        checkButton.textContent = "Check";
    }
});

continueButton.addEventListener("click", () => {
    if (continueButton.hidden) return;
    if (welcome.dataset.pose === "hello") {
        welcome.dataset.pose = "puzzled";
        greetingAudio.pause();
        greetingTap.hidden = true;
        if (welcome.dataset.skipMission === "true") {
            startGuessing();
            return;
        }
        say("A secret delivery.", "I have a letter for someone special. I forgot to ask what she looks like.");
        continueButton.textContent = "Can I help?";
        return;
    }
    if (welcome.dataset.pose === "puzzled") {
        startGuessing();
        return;
    }

    function showLetter() {
        window.clearTimeout(handoffTimer);
        handoffVideo.pause();
        welcome.hidden = true;
        delete welcome.dataset.handoff;
        delivery.hidden = false;
        delivery.focus({ preventScroll: true });
    }

    if (document.startViewTransition && window.matchMedia("(prefers-reduced-motion: no-preference)").matches) {
        continueButton.disabled = true;
        document.startViewTransition(showLetter);
    } else {
        showLetter();
    }
});

const showKeepsakesEnding = setupAfterLetter(welcome, delivery, say);
const showSealedLetter = setupLetterReader(guessForm.dataset.round, showKeepsakesEnding);
welcome.hidden = false;
playGreeting();

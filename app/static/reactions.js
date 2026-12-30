function hasTransparentCorner(video) {
    // The cropped clips have a clear corner. Some VP9 decoders render it opaque.
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const pixel = canvas.getContext("2d", { willReadFrequently: true });
    if (!pixel) return false;
    pixel.drawImage(video, 0, 0, 1, 1, 0, 0, 1, 1);
    return pixel.getImageData(0, 0, 1, 1).data[3] === 0;
}

function setupAfterLetter(scene, delivery, say) {
    const label = document.getElementById("sceneLabel");
    const afterLetter = document.getElementById("afterLetter");
    const hug = document.getElementById("hugChoice");
    const hugVideo = document.getElementById("hugVideo");
    const hugReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const hugCrossfadeMs = 180;
    scene.style.setProperty("--hug-crossfade-time", hugCrossfadeMs + "ms");
    let hugTimer;
    const smileCheck = document.getElementById("smileCheck");
    const ratingChoices = document.getElementById("ratingChoices");
    const ratingError = document.getElementById("ratingError");
    let saving = false;
    const finishSmile = document.getElementById("finishSmile");
    const replies = [
        "I can sit quietly with you. I am very good at sitting.",
        "A little smile counts. I spotted it from all the way over here.",
        "Three! I am giving you a very small, very official wave.",
        "I think the corners of your mouth just moved. My work is highly scientific.",
        "Half a grin. An excellent shape.",
        "Six! I would smile back, but someone forgot to give me a mouth.",
        "Seven! Please imagine me grinning. A little wider. Yes, like that.",
        "Eight! My cheeks would hurt by now. I am glad yours work.",
        "Nine! I think your smile is contagious. My head just did a little nod.",
        "Ten! I checked twice. Both times, ten."
    ];
    const greeting = document.getElementById("greeting");
    const sampleWish = "[Add one specific thing you’d love to do together next year.]";
    const defaultWish = "I’m so glad we shared this year. Here’s to more laughs and more little moments together.";
    let wishes = [];
    let wishIndex = 0;
    const openWish = document.getElementById("openWish");
    const nextWish = document.getElementById("nextWish");

    const receipt = document.getElementById("coffeeReceipt");
    const receiptActions = document.getElementById("receiptActions");
    const deal = document.getElementById("acceptDeal");
    const willsy = document.getElementById("askWillsy");
    const receiptReply = document.getElementById("receiptReply");
    let willsyTaps = 0;
    const followup = document.getElementById("receiptFollowup");
    async function tapReceipt(event) {
        const button = event.currentTarget;
        if (button.disabled || button !== (willsyTaps ? followup : willsy)) return;
        if (willsyTaps < 2) {
            button.disabled = deal.disabled = true;
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 12000);
            try {
                const response = await fetch("/receipt-tap", {
                    method: "POST", signal: controller.signal,
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        round_id: document.getElementById("guessForm").dataset.round,
                        choice: willsyTaps === 0 ? "willsy" : "no-willsy"
                    })
                });
                if (!response.ok) throw new Error("Receipt unavailable");
            } catch {
                receiptReply.textContent = "That tap didn’t go through. Try again?";
                return;
            } finally {
                clearTimeout(timeout);
                button.disabled = deal.disabled = false;
            }
        }
        document.getElementById("receiptPrompt").textContent = "Deal?";
        willsyTaps++;
        receiptReply.textContent = "";
        willsy.disabled = true;
        followup.hidden = false;
        if (willsyTaps === 1) {
            followup.textContent = willsy.dataset.firstReply;
        } else {
            const toRight = willsyTaps % 2 === 0;
            followup.dataset.hop = toRight ? "right" : "left";
            followup.textContent = toRight
                ? willsy.dataset.secondReply
                : "I checked the receipt again. It still says one scoop.";
        }
        followup.focus();
    }
    willsy.addEventListener("click", tapReceipt);
    followup.addEventListener("click", tapReceipt);
    deal.addEventListener("click", async () => {
        if (deal.disabled) return;
        deal.disabled = willsy.disabled = followup.disabled = true;
        receiptReply.textContent = "One moment…";
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12000);
        try {
            const response = await fetch("/coffee-deal", {
                method: "POST", signal: controller.signal,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({round_id: document.getElementById("guessForm").dataset.round})
            });
            if (!response.ok) throw new Error("Deal unavailable");
            const result = await response.json();
            if (!(ratingPreview ? result.preview : result.saved)) throw new Error("Deal unavailable");
            followup.hidden = true;
            receiptActions.hidden = true;
            document.getElementById("receiptPrompt").hidden = true;
            receiptReply.textContent = "Deal! One coffee, one ice cream. I shall bring a spoon.";
            receiptReply.focus();
        } catch {
            receiptReply.textContent = "That didn’t go through. Tap Deal! to try again.";
            deal.disabled = followup.disabled = false;
            willsy.disabled = willsyTaps > 0;
        } finally {
            clearTimeout(timeout);
        }
    });

    function showNextWish() {
        wishIndex++;
        scene.hidden = true;
        document.getElementById("wishPage").hidden = false;
        document.getElementById("wishMessage").textContent = wishes[wishIndex];
        nextWish.hidden = wishIndex >= wishes.length - 1;
        receipt.hidden = !nextWish.hidden;
        document.getElementById("wishMessage").focus();
    }
    openWish.addEventListener("click", showNextWish);
    nextWish.addEventListener("click", showNextWish);
    const ratingPreview = scene.dataset.ratingPreview === "true";

    function showRating() {
        hug.hidden = true;
        scene.dataset.pose = "rating";
        label.textContent = "Smile check";
        smileCheck.hidden = false;
        ratingChoices.hidden = false;
        finishSmile.textContent = "Skip the rating";
        const sharing = ratingPreview ? "This preview won’t save your score." : "Your rating will be shared with your friend.";
        say("How big is your smile?", "Pick 1 for a tiny smile or 10 for your biggest. " + sharing);
        greeting.focus();
    }

    ratingChoices.addEventListener("click", async (event) => {
        const button = event.target.closest("button[data-score]");
        if (!button || saving) return;
        const score = Number(button.dataset.score);
        saving = true;
        ratingError.textContent = "";
        const buttons = ratingChoices.querySelectorAll("button");
        buttons.forEach(choice => { choice.disabled = true; });
        finishSmile.disabled = true;
        try {
            const response = await fetch("/rating", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    round_id: document.getElementById("guessForm").dataset.round,
                    score
                })
            });
            if (!response.ok) throw new Error("Save failed");
            const result = await response.json();
            if (!(ratingPreview ? result.preview : result.saved)) throw new Error("Save failed");
        } catch {
            ratingError.textContent = "Your rating couldn’t be saved. Tap a number to try again, or skip.";
            return;
        } finally {
            saving = false;
            buttons.forEach(choice => { choice.disabled = false; });
            finishSmile.disabled = false;
        }
        ratingChoices.hidden = true;
        scene.dataset.reaction = score < 6 ? "listening" : "smiling";
        say(score + " out of 10.", replies[score - 1]);
        finishSmile.textContent = "One last wish";
        greeting.focus();
    });

    function showToast() {
        ratingChoices.hidden = true;
        smileCheck.hidden = true;
        delete scene.dataset.reaction;
        label.textContent = "Special delivery complete";
        scene.dataset.pose = "cheer";
        say("Happy New Year!", wishes[0]);
        openWish.hidden = wishes.length < 2;
        if (openWish.hidden) {
            scene.append(receipt);
            receipt.hidden = false;
        }
        greeting.focus();
    }

    finishSmile.addEventListener("click", showToast);
    const yes = document.getElementById("acceptHug");
    const no = document.getElementById("skipHug");
    const failure = document.getElementById("hugSaveFailure");
    let hugAnswer;
    function continueAfterChoice() {
        failure.hidden = true;
        if (hugAnswer === "yes") playHug();
        else showRating();
    }
    async function chooseHug(answer) {
        if (yes.disabled || scene.dataset.pose !== "invite") return;
        yes.disabled = no.disabled = true;
        hugAnswer = answer;
        failure.hidden = true;
        try {
            const response = await fetch("/hug-choice", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ round_id: document.getElementById("guessForm").dataset.round, answer })
            });
            if (!response.ok) throw new Error("Save failed");
            const result = await response.json();
            if (!(ratingPreview ? result.preview : result.saved)) throw new Error("Save failed");
            continueAfterChoice();
        } catch {
            failure.hidden = false;
        } finally {
            yes.disabled = no.disabled = false;
        }
    }
    yes.addEventListener("click", () => chooseHug("yes"));
    no.addEventListener("click", () => chooseHug("no"));
    document.getElementById("continueHugUnsaved").addEventListener("click", continueAfterChoice);
    function completeHug() {
        if (scene.dataset.pose !== "hug") return;
        window.clearTimeout(hugTimer);
        hugVideo.pause();
        delete scene.dataset.hugMedia;
        showRating();
    }

    function showStillHug() {
        if (scene.dataset.pose !== "hug" || scene.dataset.hugMedia === "still") return;
        window.clearTimeout(hugTimer);
        hugVideo.pause();
        scene.dataset.hugMedia = "still";
        hugTimer = window.setTimeout(completeHug, 1800);
    }

    hugVideo.addEventListener("ended", () => {
        if (scene.dataset.pose !== "hug" || scene.dataset.hugMedia !== "video") return;
        window.clearTimeout(hugTimer);
        if (hugReducedMotion.matches) {
            completeHug();
            return;
        }
        // Keep the hug stage mounted until the last frame has faded out.
        scene.dataset.hugMedia = "leaving";
        hugTimer = window.setTimeout(completeHug, hugCrossfadeMs);
    });
    hugVideo.addEventListener("error", showStillHug);
    hugReducedMotion.addEventListener("change", () => {
        if (hugReducedMotion.matches) showStillHug();
    });

    async function playHug() {
        if (scene.dataset.pose !== "invite") return;
        hug.hidden = true;
        scene.dataset.pose = "hug";
        say("One gentle hug.", "Take your time. I have no other deliveries today.");
        greeting.focus();
        if (hugReducedMotion.matches) {
            showStillHug();
            return;
        }

        // Keep the rating reachable even if the clip stalls during playback.
        hugTimer = window.setTimeout(showStillHug, 8500);
        try {
            await hugVideo.play();
            if (scene.dataset.pose !== "hug" || scene.dataset.hugMedia === "still") return;
            if (hasTransparentCorner(hugVideo)) {
                scene.dataset.hugMedia = "video";
            } else {
                showStillHug();
            }
        } catch {
            showStillHug();
        }
    }

    return function showKeepsakesEnding(keepsakes) {
        const content = keepsakes.wish;
        wishes = (Array.isArray(content) ? content : [content]).filter(line => line && line.trim());
        if (!wishes.length || wishes[0] === sampleWish) wishes[0] = defaultWish;
        wishIndex = 0;
        document.getElementById("continueButton").hidden = true;
        delivery.hidden = true;
        scene.hidden = false;
        afterLetter.hidden = false;
        label.textContent = "One more thing";
        scene.dataset.pose = "invite";
        if (!hugReducedMotion.matches) hugVideo.preload = "auto";
        say("Would you like a hug?", "I am inflated to a very comfortable level. A wave is fine, too.");
        document.getElementById("acceptHug").focus();
    };
}

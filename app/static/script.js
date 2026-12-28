function setupLetterReader(roundId, showEnding) {
    const delivery = document.getElementById("delivery");
    const cover = document.getElementById("sealedLetter");
    const envelope = document.getElementById("envelope");
    const openButton = document.getElementById("openButton");
    const reader = document.getElementById("readingPanel");
    const title = document.getElementById("readingTitle");
    const text = document.getElementById("letterText");
    const finish = document.getElementById("finishedReading");
    const confirm = document.getElementById("sealConfirm");
    const warning = document.getElementById("sealWarning");
    const seal = document.getElementById("sealLetter");
    const keep = document.getElementById("keepReading");
    const receipt = document.getElementById("letterSealed");
    const receiptTitle = document.getElementById("sealedTitle");
    const endingButton = document.getElementById("stayWithBaymax");
    const error = document.getElementById("deliveryError");
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");

    function showSealedLetter(keepsakes) {
        document.getElementById("welcome").hidden = true;
        delivery.hidden = false;
        cover.hidden = true;
        reader.hidden = true;
        text.replaceChildren();
        receipt.hidden = false;
        endingButton.hidden = !keepsakes;
        if (keepsakes) {
            endingButton.onclick = () => showEnding(keepsakes);
        }
        receiptTitle.focus();
    }

    async function requestLetter(path) {
        const response = await fetch(path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({ round_id: roundId })
        });
        if (response.status === 410) throw new Error("This visit expired. Refresh to start again.");
        if (!response.ok) throw new Error("The letter couldn’t be updated. Please try again.");
        return response.json();
    }

    function unfold(paragraphs) {
        for (const value of paragraphs) {
            const paragraph = document.createElement("p");
            paragraph.textContent = value;
            text.append(paragraph);
        }
        cover.hidden = true;
        reader.hidden = false;
        title.focus();
    }

    openButton.addEventListener("click", async () => {
        openButton.disabled = true;
        error.textContent = "";
        try {
            const result = await requestLetter("/letter");
            if (result.keepsakes) {
                showSealedLetter();
                return;
            }
            envelope.classList.add("open");
            if (motion.matches) window.setTimeout(() => unfold(result.letter), 900);
            else unfold(result.letter);
        } catch (problem) {
            error.textContent = problem.message || "The letter couldn’t open. Please try again.";
            openButton.disabled = false;
            openButton.focus();
        }
    });

    finish.addEventListener("click", () => {
        finish.hidden = true;
        confirm.hidden = false;
        warning.focus();
    });

    keep.addEventListener("click", () => {
        confirm.hidden = true;
        finish.hidden = false;
        error.textContent = "";
        finish.focus();
    });

    seal.addEventListener("click", async () => {
        seal.disabled = true;
        keep.disabled = true;
        error.textContent = "";
        try {
            const keepsakes = await requestLetter("/letter/finish");
            text.replaceChildren();
            confirm.hidden = true;
            title.textContent = "Letter sealed";
            title.focus({ preventScroll: true });
            reader.classList.add("sealing");
            const end = () => showSealedLetter(keepsakes);
            if (motion.matches) window.setTimeout(end, 440);
            else end();
        } catch (problem) {
            error.textContent = problem.message || "The letter couldn’t be sealed. Please try again.";
            seal.disabled = false;
            keep.disabled = false;
            seal.focus();
        }
    });

    return showSealedLetter;
}

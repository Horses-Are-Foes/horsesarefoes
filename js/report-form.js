const reportForm = document.querySelector("#report-form");

if (reportForm) {
  const status = document.querySelector("#report-form-status");
  const submitButton = reportForm.querySelector('button[type="submit"]');
  const fileInput = reportForm.querySelector('input[type="file"]');
  const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener("load", () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const comma = result.indexOf(",");
        if (comma < 0) {
          reject(new Error("The attachment could not be read. Please try again."));
          return;
        }
        resolve(result.slice(comma + 1));
      });
      reader.addEventListener("error", () => {
        reject(new Error("The attachment could not be read. Please try again."));
      });
      reader.readAsDataURL(file);
    });
  }

  reportForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!reportForm.reportValidity()) return;

    const formData = new FormData(reportForm);
    const report = {
      nameOrAnonymous: formData.get("nameOrAnonymous"),
      location: formData.get("location"),
      date: formData.get("date"),
      techniques: formData.get("techniques"),
      horseColor: formData.get("horseColor"),
      vision: formData.get("vision"),
      website: formData.get("website"),
    };

    const file = fileInput && fileInput.files.length > 0 ? fileInput.files[0] : null;
    if (file) {
      if (file.size === 0) {
        status.textContent = "The attachment is empty. Please choose a file that has content.";
        return;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        status.textContent = "The attachment is too large. The maximum size is 5 MB.";
        return;
      }
      status.textContent = "Reading your attachment...";
      try {
        report.attachment = {
          name: file.name,
          type: file.type || "application/octet-stream",
          data: await readFileAsBase64(file),
        };
      } catch {
        status.textContent = "The attachment could not be read. Please try again.";
        return;
      }
    }

    submitButton.disabled = true;
    status.textContent = file ? "Sending your report and attachment..." : "Sending your report...";

    try {
      const response = await fetch(reportForm.action, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(report),
      });

      let result;
      try {
        result = await response.json();
      } catch {
        throw new Error("The report service returned an unreadable response. Please email contact@horsesarefoes.com.");
      }

      if (!response.ok || result.ok !== true) {
        throw new Error(result.error || `Report submission failed (${response.status}).`);
      }

      reportForm.reset();
      status.textContent = file ? "Report and attachment sent. Thank you." : "Report sent. Thank you.";
    } catch (error) {
      status.textContent = error instanceof Error
        ? error.message
        : "Unable to send the report. Please email contact@horsesarefoes.com.";
    } finally {
      submitButton.disabled = false;
    }
  });
}

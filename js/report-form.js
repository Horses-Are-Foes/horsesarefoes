const reportForm = document.querySelector("#report-form");

if (reportForm) {
  const status = document.querySelector("#report-form-status");
  const submitButton = reportForm.querySelector('button[type="submit"]');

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

    submitButton.disabled = true;
    status.textContent = "Sending your report...";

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
      status.textContent = "Report sent. Thank you.";
    } catch (error) {
      status.textContent = error instanceof Error
        ? error.message
        : "Unable to send the report. Please email contact@horsesarefoes.com.";
    } finally {
      submitButton.disabled = false;
    }
  });
}

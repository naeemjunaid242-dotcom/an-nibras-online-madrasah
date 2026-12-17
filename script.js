alert("Welcome to An-Nibrās Online Madrasah!");

function showMessage() {
  alert("Thank you for visiting my website!");
}


const studentForm = document.getElementById("studentRegistrationForm");

studentForm.addEventListener("submit", function(event) {
    event.preventDefault();

    const studentName = document.getElementById("studentName").value;
    const studentAge = document.getElementById("studentAge").value;
    const studentGender = document.getElementById("studentGender").value;
    const parentName = document.getElementById("parentName").value;
    const studentPhone = document.getElementById("studentPhone").value;
    const programme = document.getElementById("studentProgramme").value;
    const schedule = document.getElementById("studentSchedule").value;

    const message = `NEW STUDENT REGISTRATION

Student Name: ${studentName}
Age: ${studentAge}
Gender: ${studentGender}
Parent/Guardian: ${parentName}
WhatsApp Number: ${studentPhone}
Programme: ${programme}
Preferred Schedule: ${schedule}`;

    const whatsappLink = "https://wa.me/2349160863873?text=" + encodeURIComponent(message);

    window.open(whatsappLink, "_blank");
});
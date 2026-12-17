// =====================================
// PAGE NAVIGATION
// =====================================

function showPage(pageId) {

    document.querySelectorAll(".page").forEach(page => {
        page.classList.remove("active");
    });

    document.querySelectorAll(".nav-link").forEach(link => {
        link.classList.remove("active");
    });

    const selectedPage = document.getElementById(pageId);

    if (selectedPage) {
        selectedPage.classList.add("active");
    }

    const selectedLink = document.querySelector(
        `.nav-link[data-page="${pageId}"]`
    );

    if (selectedLink) {
        selectedLink.classList.add("active");
    }

    window.scrollTo(0, 0);
}


// =====================================
// SIDEBAR NAVIGATION
// =====================================

document.querySelectorAll(".nav-link").forEach(link => {

    link.addEventListener("click", function(event) {

        event.preventDefault();

        showPage(this.dataset.page);

    });

});


// =====================================
// BUTTONS THAT OPEN PAGES
// =====================================

document.querySelectorAll("[data-open]").forEach(button => {

    button.addEventListener("click", function() {

        showPage(this.dataset.open);

    });

});

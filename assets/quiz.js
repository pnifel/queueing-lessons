/* Quiz component. Reusable in any lesson.

   Multiple choice:
     <div class="quiz" data-answer="b">
       <p class="quiz-q">Question text</p>
       <div class="quiz-options">
         <button type="button" data-key="a">Option</button> ...
       </div>
       <p class="quiz-explain" hidden>Shown once the right answer is chosen.</p>
     </div>

   Numeric answer:
     <div class="quiz" data-answer="1076" data-tolerance="10" data-unit="units">
       <p class="quiz-q">Question text</p>
       <p class="quiz-explain" hidden>...</p>
     </div>

   Optional tally:  <p class="quiz-score"></p>

   Feedback is immediate. A wrong choice can be retried; the tally counts
   questions answered correctly on the first try. */
(function () {
  "use strict";
  var quizzes = [];

  function status(el) {
    var s = el.querySelector(".quiz-status");
    if (!s) {
      s = document.createElement("p");
      s.className = "quiz-status";
      s.setAttribute("role", "status");
      var explain = el.querySelector(".quiz-explain");
      el.insertBefore(s, explain);
    }
    return s;
  }

  function finish(q, text) {
    q.done = true;
    var s = status(q.el);
    s.dataset.state = "right";
    s.textContent = text;
    var explain = q.el.querySelector(".quiz-explain");
    if (explain) explain.hidden = false;
    tally();
  }

  function miss(q, text) {
    q.tries += 1;
    var s = status(q.el);
    s.dataset.state = "wrong";
    s.textContent = text;
  }

  function tally() {
    var out = document.querySelector(".quiz-score");
    if (!out) return;
    var done = quizzes.filter(function (q) { return q.done; }).length;
    var first = quizzes.filter(function (q) { return q.done && q.tries === 0; }).length;
    out.textContent = done === 0 ? "" :
      done + " of " + quizzes.length + " answered. " + first + " correct on the first try.";
  }

  function choice(q) {
    var buttons = q.el.querySelectorAll(".quiz-options button");
    buttons.forEach(function (b) {
      b.addEventListener("click", function () {
        if (q.done) return;
        if (b.dataset.key === q.el.dataset.answer) {
          b.dataset.state = "right";
          buttons.forEach(function (x) { x.disabled = true; });
          finish(q, "Correct.");
        } else {
          b.dataset.state = "wrong";
          b.disabled = true;
          miss(q, "Not that one. Try again.");
        }
      });
    });
  }

  function numeric(q) {
    var target = parseFloat(q.el.dataset.answer);
    var tol = parseFloat(q.el.dataset.tolerance || "0");
    var unit = q.el.dataset.unit ? " " + q.el.dataset.unit : "";
    var row = document.createElement("div");
    row.className = "quiz-options";
    var input = document.createElement("input");
    input.type = "number";
    input.setAttribute("aria-label", "Your answer");
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = "Check";
    row.appendChild(input);
    row.appendChild(button);
    q.el.insertBefore(row, q.el.querySelector(".quiz-explain"));

    function check() {
      if (q.done) return;
      var v = parseFloat(input.value);
      if (isNaN(v)) { miss(q, "Type a number first."); q.tries -= 1; return; }
      if (Math.abs(v - target) <= tol) {
        input.disabled = true; button.disabled = true;
        finish(q, "Correct. The exact answer is " + target.toLocaleString("en-US") + unit + ".");
      } else {
        miss(q, v < target ? "Too low. Try again." : "Too high. Try again.");
      }
    }
    button.addEventListener("click", check);
    input.addEventListener("keydown", function (e) { if (e.key === "Enter") check(); });
  }

  function init() {
    document.querySelectorAll(".quiz").forEach(function (el) {
      var q = { el: el, done: false, tries: 0 };
      quizzes.push(q);
      if (el.querySelector(".quiz-options")) choice(q); else numeric(q);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

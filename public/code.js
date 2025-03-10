(function () {
    const app = document.querySelector(".app");
    const socket = io("http://localhost:3000"); // Ensure correct socket.io connection

    console.log("JavaScript Loaded!"); // Debugging step

    let uname;

    // Ensure the Join button exists before adding an event listener
    const joinButton = document.querySelector(".join-screen #join-user");
    if (!joinButton) {
        console.error("Join button NOT found! Check your HTML.");
        return;
    }

    // Handle "Join" button click
    joinButton.addEventListener("click", function () {
        console.log("Join button clicked!");

        let username = document.querySelector(".join-screen #username").value;
        if (username.trim().length === 0) {
            alert("Please enter a username!");
            return;
        }

        console.log(`Username entered: ${username}`);
        
        socket.emit("newuser", username);
        uname = username;

        document.querySelector(".join-screen").classList.remove("active");
        console.log("Join screen hidden");

        document.querySelector(".chat-screen").classList.add("active");
        console.log("Chat screen displayed");
    });

    // Ensure the Send button exists before adding an event listener
    const sendButton = document.querySelector(".chat-screen #send-message");
    if (!sendButton) {
        console.error("Send button NOT found! Check your HTML.");
        return;
    }

    // Handle sending messages
    sendButton.addEventListener("click", function () {
        let messageInput = document.querySelector(".chat-screen #message-input");
        if (!messageInput) {
            console.error("Message input NOT found! Check your HTML.");
            return;
        }

        let message = messageInput.value.trim();
        if (message.length === 0) {
            return;
        }

        console.log(`Sending message: ${message}`);

        renderMessage("my", {
            username: uname,
            text: message
        });

        socket.emit("chat", {
            username: uname,
            text: message
        });

        messageInput.value = ""; // Clear input field after sending
    });

    // Ensure the Exit button exists before adding an event listener
    const exitButton = document.querySelector(".chat-screen #exit-chat");
    if (!exitButton) {
        console.error("Exit button NOT found! Check your HTML.");
        return;
    }

    // Handle user exit
    exitButton.addEventListener("click", function () {
        socket.emit("exituser", uname);
        window.location.reload();
    });

    // Handle incoming messages from server
    socket.on("update", function (update) {
        console.log(`Received update: ${update}`);
        renderMessage("update", update);
    });

    socket.on("chat", function (message) {
        console.log(`Received message from ${message.username}: ${message.text}`);
        renderMessage("other", message);
    });

    // Function to render messages in the chat window
    function renderMessage(type, message) {
        let messageContainer = document.querySelector(".chat-screen .messages");
        if (!messageContainer) {
            console.error("Message container NOT found! Check your HTML.");
            return;
        }

        let el = document.createElement("div");

        if (type === "my") {
            el.setAttribute("class", "message my-message");
            el.innerHTML = `
                <div>
                    <div class="name">You</div>
                    <div class="text">${message.text}</div>
                </div>
            `;
        } else if (type === "other") {
            el.setAttribute("class", "message other-message");
            el.innerHTML = `
                <div>
                    <div class="name">${message.username}</div>
                    <div class="text">${message.text}</div>
                </div>
            `;
        } else if (type === "update") {
            el.setAttribute("class", "update");
            el.innerText = message;
        }

        messageContainer.appendChild(el);
        messageContainer.scrollTop = messageContainer.scrollHeight - messageContainer.clientHeight;
    }

})();



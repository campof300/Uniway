function openPostModal(image, caption, username, location, postId) {
    console.log("Opening modal for:", image, caption, username, location, postId);

    // ✅ Update modal content dynamically
    document.getElementById("postImage").src = image;
    document.getElementById("postCaption").innerText = caption;
    document.getElementById("postUsername").innerText = username;
    document.getElementById("postLocation").innerText = location ? " • " + location : ""; 
    document.getElementById("postModal").style.display = "flex";

    // ✅ Assign the selected postId correctly
    selectedPostId = postId;

    // ✅ Fetch comments for the selected post
    fetchComments(postId);
}

// ✅ Close Modal Function
function closePostModal() {
    document.getElementById("postModal").style.display = "none";
}

// ✅ Fetch Comments for the Selected Post
// ✅ Fetch Comments for the Selected Post
// ✅ Fetch Comments for the Selected Post
// ✅ Fetch Comments for the Selected Post
// ✅ Fetch Comments for the Selected Post
function fetchComments(postId) {
    fetch(`/get-comments?postId=${postId}`)
    .then(response => response.json())
    .then(data => {
        const commentSection = document.getElementById("commentSection");
        commentSection.innerHTML = ""; // Clear previous comments

        const loggedInUser = "{{user.username}}"; // Get the logged-in user
        const postOwner = data.postOwner; // The user who owns the post

        // ✅ Add comments dynamically
        data.comments.forEach(comment => {
            const commentDiv = document.createElement("div");
            commentDiv.classList.add("comment-container");

            // ✅ Allow comment deletion if user is the post owner OR the comment owner
            let deleteButton = "";
            if (comment.username === loggedInUser || postOwner === loggedInUser) {
                deleteButton = `
                    <span class="delete-btn" onclick="deleteComment('${comment._id}', '${postId}')">🗑</span>
                `;
            }

            commentDiv.innerHTML = `
                <strong>${comment.username}</strong>: ${comment.text}
                ${deleteButton}
            `;
            commentSection.appendChild(commentDiv);
        });
    });
}




// ✅ Delete Comment Function (Add it HERE)
function deleteComment(commentId, postId) {
    if (!confirm("Are you sure you want to delete this comment?")) return;

    fetch("/delete-comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commentId, postId })
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            alert("Comment deleted successfully!");
            fetchComments(postId); // ✅ Refresh comments after deletion
        } else {
            alert("Error deleting comment.");
        }
    })
    .catch(error => {
        console.error("Error:", error);
        alert("Error deleting comment.");
    });
}

// ✅ Add Comment to Post
function addComment() {
    const commentText = document.getElementById("commentInput").value.trim();
    if (!commentText) return;

    fetch("/add-comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId: selectedPostId, commentText })
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            document.getElementById("commentInput").value = "";
            fetchComments(selectedPostId);
        } else {
            alert("Error adding comment.");
        }
    });
}

// ✅ Toggle the 3-dot options menu
function togglePostOptions() {
    const menu = document.getElementById("postOptionsMenu");
    menu.style.display = menu.style.display === "block" ? "none" : "block";
}

// ✅ Edit Post (Modify Caption & Location)
function editPost() {
    const newCaption = prompt("Enter new caption:", document.getElementById("postCaption").innerText);
    const newLocation = prompt("Enter new location:", document.getElementById("postLocation").innerText.replace(" • ", ""));
    
    if (newCaption !== null || newLocation !== null) {
        fetch("/edit-post", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ postId: selectedPostId, newCaption, newLocation })
        })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                document.getElementById("postCaption").innerText = newCaption;
                document.getElementById("postLocation").innerText = newLocation ? " • " + newLocation : "";
                alert("Post updated successfully!");
                togglePostOptions();
            } else {
                alert("Error updating post.");
            }
        });
    }
}

// ✅ Delete Post
function deletePost() {
    if (confirm("Are you sure you want to delete this post?")) {
        fetch("/delete-post", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ postId: selectedPostId })
        })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                alert("Post deleted successfully!");
                closePostModal();
                location.reload(); // Refresh profile page to remove the post
            } else {
                alert("Error deleting post.");
            }
        });
    }
}

const hbs = require("hbs");
const express = require("express");
const path = require("path");
const http = require("http");
const socketIO = require("socket.io");
const session = require("express-session");
const mongoose = require("mongoose"); 
const collection = require("./mongodb");
const multer = require("multer");
const fs = require("fs");

hbs.registerHelper("escapeJS", function (string) {
    if (!string) return "";  // Handle empty or undefined values
    return string.replace(/'/g, "\\'").replace(/"/g, '\\"'); // Escape quotes
});

const app = express();
const server = http.createServer(app);
const io = socketIO(server);

// Ensure "uploads/" directory exists
const uploadDir = "public/uploads/";
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

// Configure Multer for Post Image Uploads
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        cb(null, req.session.user.username + "-" + Date.now() + "-" + file.originalname);
    }
});
const upload = multer({ storage: storage });

// Session Middleware
app.use(
    session({
        secret: "yourSecretKey",
        resave: false,
        saveUninitialized: false,
        cookie: { secure: false },
    })
);

// Serve static files
app.use(express.static(path.join(__dirname, '../public')));

io.on("connection", function(socket){
    console.log("A user connected");

    socket.on("newuser",function(username){
        socket.broadcast.emit("update", username + " joined the conversation");
    });
    socket.on("exituser",function(username){
        socket.broadcast.emit("update", username + " left the conversation");
    });
    socket.on("chat",function(message){
        socket.broadcast.emit("chat", message);
    });

    socket.on("disconnect", () => {
        console.log("User disconnected");
    });
});

const templatePath = path.join(__dirname, '../templates');

app.use(express.json());
app.set("view engine", "hbs");
app.set("views", templatePath);
app.use(express.urlencoded({ extended: false }));

// Middleware to check if user is authenticated
const isAuthenticated = (req, res, next) => {
    if (!req.session.user) {
        return res.redirect("/login");
    }
    next();
};

// Routes
app.get("/", (req, res) => {
    res.render("login");
});

app.get("/signup", (req, res) => {
    res.render("signup");
});

app.get("/home", isAuthenticated, (req, res) => {
    res.render("home", { user: req.session.user });
});

app.get("/chat", isAuthenticated, (req, res) => {
    res.render("chat");
});

app.get("/explore", isAuthenticated, (req, res) => {
    res.render("explore");
});

app.get("/add-post", isAuthenticated, (req, res) => {
    res.render("addpost");
});

app.post("/signup", async (req, res) => {
    const data = {
        username: req.body.username,
        firstname: req.body.firstname,
        lastname: req.body.lastname,
        email: req.body.email,
        password: req.body.password,
        bio: "",
        profilePic: "/images/default-avatar.png",
        posts: []
    };

    await collection.insertMany([data]);

    req.session.user = data;
    res.redirect("/home");
});

app.post("/login", async (req, res) => {
    try {
        const check = await collection.findOne({ username: req.body.username });

        if (check && check.password === req.body.password) {
            req.session.user = check;
            res.redirect("/home");
        } else {
            res.send("Wrong username or password");
        }
    } catch (error) {
        console.error("Login error:", error);
        res.status(500).send("Login error.");
    }
});

app.get("/logout", (req, res) => {
    req.session.destroy(() => {
        res.redirect("/");
    });
});

// 1️⃣ Render the search page
app.get("/search", isAuthenticated, (req, res) => {
    res.render("search"); // No users needed initially, users appear dynamically
});

// 2️⃣ API to fetch usernames in real time
app.get("/search-users", isAuthenticated, async (req, res) => {
    try {
        const query = req.query.username;
        if (!query) return res.json([]); // Return empty array if no input

        const users = await collection.find(
            { username: { $regex: query, $options: "i" } }, 
            { username: 1, profilePic: 1, _id: 0 } // Only fetch username & profile pic
        );

        res.json(users);
    } catch (error) {
        console.error("Search error:", error);
        res.status(500).json([]);
    }
});


// Show user profile
app.get("/profile", isAuthenticated, async (req, res) => {
    try {
        const user = await collection.findOne({ username: req.session.user.username });

        res.render("profile", { user });
    } catch (error) {
        console.error("Error fetching profile:", error);
        res.status(500).send("Error loading profile.");
    }
});

// Show edit profile page
app.get("/profile/edit", isAuthenticated, (req, res) => {
    res.render("editprofile", { user: req.session.user });
});

// Update Bio
app.post("/profile/update-bio", isAuthenticated, async (req, res) => {
    try {
        const username = req.session.user.username;
        const newBio = req.body.bio.trim();

        if (!newBio) {
            return res.status(400).send("Bio cannot be empty.");
        }

        await collection.updateOne({ username: username }, { $set: { bio: newBio } });

        const updatedUser = await collection.findOne({ username: username });
        req.session.user = updatedUser;

        res.redirect("/profile");
    } catch (error) {
        console.error("Error updating bio:", error);
        res.status(500).send("Error updating bio.");
    }
});

// ✅ Profile Picture Upload Route
app.post("/profile/upload-pic", isAuthenticated, upload.single("profilePic"), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).send("No file uploaded.");
        }

        const username = req.session.user.username;
        const profilePicPath = "/uploads/" + req.file.filename;

        // Update the user's profile picture in the database
        await collection.updateOne({ username: username }, { $set: { profilePic: profilePicPath } });

        // Update session user data
        req.session.user.profilePic = profilePicPath;

        res.redirect("/profile"); // Redirect back to the profile page
    } catch (error) {
        console.error("Error uploading profile picture:", error);
        res.status(500).send("Error uploading profile picture.");
    }
});


// Handle Post Upload
// Handle Post Upload
app.post("/add-post", isAuthenticated, upload.single("image"), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).send("No file uploaded.");
        }

        const username = req.session.user.username;
        const postImagePath = "/uploads/" + req.file.filename;
        const caption = req.body.caption || "";
        const location = req.body.location || "";

        const newPost = {
            _id: new mongoose.Types.ObjectId(),
            image: postImagePath,
            caption: caption,
            location: location,
            date: new Date(),
        };

        await collection.updateOne(
            { username: username },
            { $push: { posts: newPost } }
        );

        const updatedUser = await collection.findOne({ username: username });
        req.session.user = updatedUser;

        res.redirect("/profile");
    } catch (error) {
        console.error("Error uploading post:", error);
        res.status(500).send("Error uploading post.");
    }
});

// API to Handle Comment Submission
app.post("/add-comment", isAuthenticated, async (req, res) => {
    try {
        const { postId, commentText } = req.body;
        const username = req.session.user.username;

        if (!commentText.trim()) {
            return res.status(400).json({ success: false, message: "Comment cannot be empty." });
        }

        const comment = {
            username: username,
            text: commentText,
            date: new Date()
        };

        await collection.updateOne(
            { "posts._id": postId },
            { $push: { "posts.$.comments": comment } }
        );

        res.json({ success: true });
    } catch (error) {
        console.error("Error adding comment:", error);
        res.status(500).json({ success: false, message: "Error adding comment." });
    }
});

// API to Fetch Comments
app.get("/get-comments", isAuthenticated, async (req, res) => {
    try {
        const postId = req.query.postId;

        // ✅ Find the post and retrieve its owner
        const userWithPost = await collection.findOne({ "posts._id": postId }, { "posts.$": 1, username: 1 });

        if (!userWithPost || !userWithPost.posts || userWithPost.posts.length === 0) {
            return res.status(404).json({ success: false, message: "Post not found" });
        }

        const post = userWithPost.posts[0];

        res.json({
            success: true,
            comments: post.comments || [],
            postOwner: userWithPost.username // ✅ Pass the post owner's username
        });
    } catch (error) {
        console.error("Error fetching comments:", error);
        res.status(500).json({ success: false, message: "Error fetching comments." });
    }
});



app.post("/delete-comment", isAuthenticated, async (req, res) => {
    try {
        const { commentId, postId } = req.body;
        console.log("Deleting comment:", commentId, "from post:", postId);

        // ✅ Find the user who owns the post
        const userWithPost = await collection.findOne({ "posts._id": postId });

        if (!userWithPost) {
            return res.status(404).json({ success: false, message: "Post not found" });
        }

        // ✅ Find the specific post
        const post = userWithPost.posts.find(p => p._id.toString() === postId);
        if (!post) {
            return res.status(404).json({ success: false, message: "Post not found" });
        }

        // ✅ Find the comment inside the post
        const commentIndex = post.comments.findIndex(c => c._id.toString() === commentId);
        if (commentIndex === -1) {
            return res.status(404).json({ success: false, message: "Comment not found" });
        }

        // ✅ Check if the request user is:
        // - The **owner of the post**
        // - OR The **author of the comment**
        const isPostOwner = userWithPost.username === req.session.user.username;
        const isCommentOwner = post.comments[commentIndex].username === req.session.user.username;

        if (!isPostOwner && !isCommentOwner) {
            return res.status(403).json({ success: false, message: "Unauthorized to delete this comment" });
        }

        // ✅ Remove the comment
        post.comments.splice(commentIndex, 1);
        await userWithPost.save();

        console.log("Comment deleted successfully.");
        res.json({ success: true, message: "Comment deleted successfully" });

    } catch (error) {
        console.error("Error deleting comment:", error);
        res.status(500).json({ success: false, message: "Error deleting comment." });
    }
});

// Show Full Post (with Caption & Edit/Delete)
// Fetch Single Post Page
app.get("/post/:postId", isAuthenticated, async (req, res) => {
    try {
        const postId = req.params.postId;
        const user = await collection.findOne({ "posts._id": postId }, { "posts.$": 1 });

        if (!user || !user.posts || user.posts.length === 0) {
            return res.status(404).send("Post not found");
        }

        res.render("post", { post: user.posts[0], user: req.session.user });
    } catch (error) {
        console.error("Error fetching post:", error);
        res.status(500).send("Error fetching post.");
    }
});


// Edit Post
app.post("/edit-post", isAuthenticated, async (req, res) => {
    try {
        const { postId, newCaption, newLocation } = req.body;

        await collection.updateOne(
            { "posts._id": new mongoose.Types.ObjectId(postId) },
            { $set: { "posts.$.caption": newCaption, "posts.$.location": newLocation } }
        );

        res.json({ success: true });
    } catch (error) {
        console.error("Error editing post:", error);
        res.json({ success: false });
    }
});



app.post("/delete-post", isAuthenticated, async (req, res) => {
    try {
        const { postId } = req.body;

        await collection.updateOne(
            { username: req.session.user.username },
            { $pull: { posts: { _id: new mongoose.Types.ObjectId(postId) } } }
        );

        res.json({ success: true });
    } catch (error) {
        console.error("Error deleting post:", error);
        res.json({ success: false });
    }
});

app.post("/delete-comment", isAuthenticated, async (req, res) => {
    try {
        const { commentId, postId } = req.body;
        console.log("Deleting comment:", commentId, "from post:", postId);

        // ✅ Find the post
        const userWithPost = await collection.findOne({ "posts._id": postId });

        if (!userWithPost) {
            return res.status(404).json({ success: false, message: "Post not found" });
        }

        // ✅ Find the specific post
        const post = userWithPost.posts.find(p => p._id.toString() === postId);
        if (!post) {
            return res.status(404).json({ success: false, message: "Post not found" });
        }

        // ✅ Find the comment inside the post
        const commentIndex = post.comments.findIndex(c => c._id.toString() === commentId);
        if (commentIndex === -1) {
            return res.status(404).json({ success: false, message: "Comment not found" });
        }

        // ✅ Check if the request user is:
        // - The **owner of the post**
        // - OR The **author of the comment**
        const isPostOwner = userWithPost.username === req.session.user.username;
        const isCommentOwner = post.comments[commentIndex].username === req.session.user.username;

        if (!isPostOwner && !isCommentOwner) {
            return res.status(403).json({ success: false, message: "Unauthorized to delete this comment" });
        }

        // ✅ Remove the comment
        post.comments.splice(commentIndex, 1);
        await userWithPost.save();

        console.log("Comment deleted successfully.");
        res.json({ success: true, message: "Comment deleted successfully" });

    } catch (error) {
        console.error("Error deleting comment:", error);
        res.status(500).json({ success: false, message: "Error deleting comment." });
    }
});





// Display User Profile with Posts
app.get("/profile/:username", isAuthenticated, async (req, res) => {
    try {
        const profileUser = await collection.findOne({ username: req.params.username });

        if (!profileUser) {
            return res.status(404).send("User not found");
        }

        const isOwnProfile = req.session.user.username === profileUser.username;
        
        // ✅ Pass user data to userprofile.hbs
        res.render("userprofile", { profileUser, user: req.session.user, isOwnProfile });
    } catch (error) {
        console.error("Error fetching user profile:", error);
        res.status(500).send("Error fetching profile");
    }
});



server.listen(3000, () => {
    console.log("Server running on port 3000");
});




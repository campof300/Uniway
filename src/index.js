const hbs = require("hbs");
const express = require("express");
const path = require("path");
const http = require("http");
const socketIO = require("socket.io");
const session = require("express-session");
const mongoose = require("mongoose"); 

// Set strictQuery before any mongoose operations
mongoose.set('strictQuery', true);

const { UserCollection, RoommateCollection } = require("./mongodb");
const multer = require("multer");
const fs = require("fs");

// Register partials directory
hbs.registerPartials(path.join(__dirname, '../templates/partials'));

hbs.registerHelper("escapeJS", function (string) {
    if (!string) return "";  // Handle empty or undefined values
    return string.replace(/'/g, "\\'").replace(/"/g, '\\"'); // Escape quotes
});

// ✅ Register "ne" helper to check if two values are not equal
hbs.registerHelper("ne", function (a, b) {
    return a !== b;
});

// Register includes helper to check if a value exists in an array
hbs.registerHelper("includes", function (array, value) {
    if (!array || !Array.isArray(array)) return false;
    return array.some(item => item.toString() === value.toString());
});

// Register eq helper to compare values
hbs.registerHelper("eq", function (a, b) {
    return a === b;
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

// Store active chat rooms with their locations
const activeRooms = new Map();

// Store user locations
const userLocations = new Map();

// Direct Message Schema
const directMessageSchema = new mongoose.Schema({
    from: String,
    to: String,
    text: String,
    date: { type: Date, default: Date.now },
    read: { type: Boolean, default: false }
});

const DirectMessage = mongoose.model('DirectMessage', directMessageSchema);

// Store active DM users
const activeUsers = new Map();

io.on("connection", function(socket){
    console.log("A user connected");

    socket.on("join-room", function(data){
        const { room, username, location } = data;
        socket.join(room);
        
        // Store user's location
        if (location) {
            userLocations.set(username, location);
        }
        
        // Update active rooms
        if (!activeRooms.has(room)) {
            activeRooms.set(room, {
                id: room,
                name: getRoomName(room),
                users: new Map(),
                location: location || null // Use first user's location as room location
            });
        }
        
        const roomData = activeRooms.get(room);
        roomData.users.set(username, {
            joinedAt: new Date(),
            location: location || null
        });
        
        // Emit updated room info to all clients
        io.emit('rooms-update', Array.from(activeRooms.values()).map(room => ({
            id: room.id,
            name: room.name,
            activeUsers: room.users.size,
            location: room.location
        })));
        
        socket.to(room).emit("update", username + " joined the " + room + " chat");
    });

    socket.on("exituser", function(data){
        const { room, username } = data;
        socket.leave(room);
        
        // Update active rooms
        if (activeRooms.has(room)) {
            const roomData = activeRooms.get(room);
            roomData.users.delete(username);
            
            if (roomData.users.size === 0) {
                activeRooms.delete(room);
            }
            
            // Emit updated room info
            io.emit('rooms-update', Array.from(activeRooms.values()).map(room => ({
                id: room.id,
                name: room.name,
                activeUsers: room.users.size,
                location: room.location
            })));
        }
        
        // Remove user's location
        userLocations.delete(username);
        
        socket.to(room).emit("update", username + " left the " + room + " chat");
    });

    socket.on("chat", function(message){
        const { room } = message;
        io.to(room).emit("chat", message);
    });

    // Handle direct message connection
    socket.on('join-dm', function(data) {
        const { userId } = data;
        activeUsers.set(userId, socket.id);
        console.log(`User ${userId} connected to DM`);
    });

    // Handle sending direct messages
    socket.on('send-dm', async function(message) {
        try {
            const newMessage = new DirectMessage({
                from: message.from,
                to: message.to,
                text: message.text,
                date: new Date(),
                read: false
            });
            await newMessage.save();

            // Send to recipient if online
            const recipientUser = await UserCollection.findOne({ username: message.to });
            if (recipientUser) {
                const recipientSocketId = activeUsers.get(recipientUser._id.toString());
                if (recipientSocketId) {
                    io.to(recipientSocketId).emit('new-dm', newMessage);
                }
            }

            // Send back to sender
            socket.emit('message-sent', { success: true, message: newMessage });
        } catch (error) {
            console.error('Error sending DM:', error);
            socket.emit('message-sent', { success: false, error: 'Failed to send message' });
        }
    });

    socket.on("disconnect", () => {
        for (const [userId, socketId] of activeUsers.entries()) {
            if (socketId === socket.id) {
                activeUsers.delete(userId);
                break;
            }
        }
        console.log("User disconnected from DM");
    });
});

// Helper function to get room display name
function getRoomName(roomId) {
    const names = {
        'global': '🌍 Global Chat',
        'english': '🇬🇧 English Chat',
        'scottish': '🏴󠁧󠁢󠁳󠁣󠁴󠁿 Scottish Chat',
        'french': '🇷🇴 French Chat'
    };
    return names[roomId] || 'Chat Room';
}

// API endpoint to get nearby rooms
app.get("/api/nearby-rooms", async (req, res) => {
    try {
        const { lat, lon } = req.query;
        const userLat = parseFloat(lat);
        const userLon = parseFloat(lon);
        
        if (isNaN(userLat) || isNaN(userLon)) {
            return res.status(400).json({ error: "Invalid coordinates" });
        }
        
        // Convert activeRooms to array and add distance
        const nearbyRooms = Array.from(activeRooms.values())
            .map(room => {
                // Get the average location of all users in the room
                let avgLat = 0, avgLon = 0, count = 0;
                room.users.forEach(userData => {
                    if (userData.location) {
                        avgLat += userData.location.latitude;
                        avgLon += userData.location.longitude;
                        count++;
                    }
                });
                
                if (count > 0) {
                    avgLat /= count;
                    avgLon /= count;
                    
                    return {
                        id: room.id,
                        name: room.name,
                        activeUsers: room.users.size,
                        distance: calculateDistance(userLat, userLon, avgLat, avgLon)
                    };
                }
                return null;
            })
            .filter(room => room !== null && room.distance <= 50) // Show rooms within 50km
            .sort((a, b) => a.distance - b.distance);
        
        res.json(nearbyRooms);
    } catch (error) {
        console.error("Error getting nearby rooms:", error);
        res.status(500).json({ error: "Server error" });
    }
});

// Helper function to calculate distance between two points
function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371; // Earth's radius in km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
        Math.sin(dLat/2) * Math.sin(dLat/2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
        Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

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
    if (req.session.user) {
        res.redirect("/home");
    } else {
        res.redirect("/login");
    }
});

app.get("/login", (req, res) => {
    if (req.session.user) {
        res.redirect("/home");
    } else {
        res.render("login");
    }
});

app.get("/signup", (req, res) => {
    res.render("signup");
});

// Helper function to calculate distance between two points in miles
function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 3959; // Earth's radius in miles
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
        Math.sin(dLat/2) * Math.sin(dLat/2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
        Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

app.get("/home", isAuthenticated, async (req, res) => {
    try {
        // Get the current user with populated friends
        const user = await UserCollection.findById(req.session.user._id)
            .populate({ 
                path: "friends", 
                model: UserCollection.modelName,
                select: "username profilePic posts location"
            });

        let allPosts = [...user.posts]; // Start with user's own posts

        // Add friends' posts
        user.friends.forEach(friend => {
            if (friend.posts && friend.posts.length > 0) {
                friend.posts.forEach(post => {
                    allPosts.push({
                        ...post.toObject(),
                        username: friend.username,
                        profilePic: friend.profilePic,
                        isFromFriend: true
                    });
                });
            }
        });

        // Check if user has valid location coordinates
        const hasValidLocation = !!(
            user.location?.coordinates?.latitude && 
            user.location?.coordinates?.longitude && 
            !isNaN(user.location.coordinates.latitude) && 
            !isNaN(user.location.coordinates.longitude)
        );

        // Find nearby users (within 50km radius)
        if (hasValidLocation) {
            const nearbyUsers = await UserCollection.find({
                _id: { $nin: [...user.friends.map(f => f._id), user._id] },
                'location.coordinates': { $exists: true },
                $and: [
                    { 'location.coordinates.latitude': { $exists: true }},
                    { 'location.coordinates.longitude': { $exists: true }}
                ]
            }).select("username profilePic posts location");

            // Filter users by distance and add their posts
            nearbyUsers.forEach(nearbyUser => {
                if (nearbyUser.location && nearbyUser.location.coordinates) {
                    const distance = calculateDistance(
                        user.location.coordinates.latitude,
                        user.location.coordinates.longitude,
                        nearbyUser.location.coordinates.latitude,
                        nearbyUser.location.coordinates.longitude
                    );

                    // If user is within 50km, add their posts
                    if (distance <= 50) {
                        nearbyUser.posts.forEach(post => {
                            allPosts.push({
                                ...post.toObject(),
                                username: nearbyUser.username,
                                profilePic: nearbyUser.profilePic,
                                distance: Math.round(distance),
                                isNearby: true
                            });
                        });
                    }
                }
            });
        }

        // Sort posts by date (newest first)
        allPosts.sort((a, b) => b.date - a.date);

        res.render("home", { 
            user,
            posts: allPosts,
            hasLocation: hasValidLocation
        });
    } catch (error) {
        console.error("Error fetching home feed:", error);
        res.status(500).send("Error loading home feed.");
    }
});

app.get("/chat", isAuthenticated, (req, res) => {
    res.render("chat", { 
        user: req.session.user,
        isChatRoom: true // Add this to differentiate from direct chat
    });
});

app.get("/explore", isAuthenticated, (req, res) => {
    res.render("explore", { 
        user: req.session.user,
        mapApiKey: process.env.GOOGLE_MAPS_API_KEY 
    });
});

app.get("/add-post", isAuthenticated, (req, res) => {
    res.render("addpost");
});

// Update user location
app.post("/update-location", isAuthenticated, async (req, res) => {
    try {
        const { city, country, coordinates } = req.body;
        const username = req.session.user.username;

        await UserCollection.updateOne(
            { username: username },
            {
                $set: {
                    location: {
                        city,
                        country,
                        coordinates
                    }
                }
            }
        );

        // Update session user data
        const updatedUser = await UserCollection.findOne({ username: username });
        req.session.user = updatedUser;

        res.json({ success: true });
    } catch (error) {
        console.error("Error updating location:", error);
        res.status(500).json({ error: "Failed to update location" });
    }
});

app.get("/support", isAuthenticated, async (req, res) => {
    try {
        const user = await UserCollection.findOne({ username: req.session.user.username });
        res.render("support", { 
            user,
            location: user.location || null
        });
    } catch (error) {
        console.error("Error loading support page:", error);
        res.status(500).send("Error loading support page.");
    }
});

app.post("/signup", async (req, res) => {
    try {
    const data = {
        username: req.body.username,
        firstname: req.body.firstname,
        lastname: req.body.lastname,
        email: req.body.email,
        password: req.body.password,
        bio: "",
        profilePic: "/images/default-avatar.png",
            location: {
                city: "",
                country: "",
                coordinates: {
                    latitude: null,
                    longitude: null
                }
            },
            posts: [],
            friends: [],
            friendRequests: []
        };

        const newUser = await UserCollection.create(data);
        req.session.user = newUser;
    res.redirect("/home");
    } catch (error) {
        console.error("Signup error:", error);
        res.status(500).send("Error during signup: " + error.message);
    }
});

app.post("/login", async (req, res) => {
    try {
        const check = await UserCollection.findOne({ username: req.body.username });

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
    res.render("search", { user: req.session.user }); // Pass the user object to the template
});

// 2️⃣ API to fetch usernames in real time
app.get("/search-users", isAuthenticated, async (req, res) => {
    try {
        const query = req.query.username;
        if (!query) return res.json([]); // Return empty array if no input

        const users = await UserCollection.find(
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
        const user = await UserCollection.findOne({ username: req.session.user.username });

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

        await UserCollection.updateOne({ username: username }, { $set: { bio: newBio } });

        const updatedUser = await UserCollection.findOne({ username: username });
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
        await UserCollection.updateOne({ username: username }, { $set: { profilePic: profilePicPath } });

        // Update session user data
        req.session.user.profilePic = profilePicPath;

        res.redirect("/profile"); // Redirect back to the profile page
    } catch (error) {
        console.error("Error uploading profile picture:", error);
        res.status(500).send("Error uploading profile picture.");
    }
});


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

        await UserCollection.updateOne(
            { username: username },
            { $push: { posts: newPost } }
        );

        const updatedUser = await UserCollection.findOne({ username: username });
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

        await UserCollection.updateOne(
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
        const userWithPost = await UserCollection.findOne({ "posts._id": postId }, { "posts.$": 1, username: 1 });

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
        const userWithPost = await UserCollection.findOne({ "posts._id": postId });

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
        const user = await UserCollection.findOne({ "posts._id": postId }, { "posts.$": 1 });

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

        await UserCollection.updateOne(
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

        await UserCollection.updateOne(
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
        const userWithPost = await UserCollection.findOne({ "posts._id": postId });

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
        const profileUser = await UserCollection.findOne({ username: req.params.username });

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

app.post("/send-friend-request", isAuthenticated, async (req, res) => {
    try {
        const { targetUserId } = req.body;
        const senderId = req.session.user._id;

        // Check if request already exists
        const targetUser = await UserCollection.findById(targetUserId);
        if (targetUser.friendRequests.includes(senderId)) {
            return res.json({ success: false, message: "Friend request already sent" });
        }

        // Add request to target user's friendRequests
        await UserCollection.findByIdAndUpdate(targetUserId, {
            $addToSet: { friendRequests: senderId }
        });

        res.json({ success: true });
    } catch (error) {
        console.error("Error sending friend request:", error);
        res.status(500).json({ success: false });
    }
});

app.get("/notifications", isAuthenticated, async (req, res) => {
    try {
        const user = await UserCollection.findById(req.session.user._id)
            .populate({ path: "friendRequests", model: UserCollection.modelName, select: "username profilePic" });

        res.render("notifications", { user, friendRequests: user.friendRequests });

    } catch (error) {
        console.error("Error fetching notifications:", error);
        res.status(500).send("Error fetching notifications.");
    }
});




app.post("/handle-friend-request", isAuthenticated, async (req, res) => {
    try {
        const { senderId, action } = req.body;
        const recipientId = req.session.user._id;

        const recipient = await UserCollection.findById(recipientId);
        const sender = await UserCollection.findById(senderId);

        if (!recipient || !sender) {
            return res.status(404).json({ success: false, message: "User not found." });
        }

        // Remove request from recipient's list
        recipient.friendRequests = recipient.friendRequests.filter(id => id.toString() !== senderId);

        if (action === "accept") {
            recipient.friends.push(senderId);
            sender.friends.push(recipientId);
            await sender.save();
        }

        await recipient.save();
        res.json({ success: true, message: action === "accept" ? "Friend request accepted!" : "Friend request declined." });

    } catch (error) {
        console.error("Error handling friend request:", error);
        res.status(500).json({ success: false, message: "Error handling friend request." });
    }
});

// Roommate finder routes
app.get('/roommate-finder', isAuthenticated, async (req, res) => {
    try {
        console.log('Current user ID:', req.session.user._id);
        
        // Fetch all roommate profiles
        const profiles = await RoommateCollection.find({}).populate({
            path: 'userId',
            model: UserCollection,
            select: 'username firstname lastname profilePic email'
        }).lean();

        console.log('Found profiles:', profiles);

        // Format the profiles for display
        const formattedProfiles = profiles.map(profile => {
            console.log('Processing profile:', profile);
            return {
                _id: profile.userId?._id || profile._id,
                name: profile.name || (profile.userId ? `${profile.userId.firstname} ${profile.userId.lastname}` : 'Unknown'),
                email: profile.userId?.email || profile.email,
                profilePic: profile.userId?.profilePic || profile.profilePic || '/images/default-avatar.png',
                university: profile.university || 'Not specified',
                studentType: profile['study-level'] || 'Not specified',
                budget: profile.budget ? `£${profile.budget}` : 'Not specified',
                moveIn: profile['move-in-date'] ? new Date(profile['move-in-date']).toLocaleDateString() : 'Not specified',
                gender: profile.gender || 'Not specified',
                religion: profile.religion || 'Not specified',
                preferences: [
                    profile.cleanliness && `Cleanliness: ${profile.cleanliness}`,
                    profile.schedule && `Schedule: ${profile.schedule}`,
                    profile.smoking && `Smoking: ${profile.smoking}`,
                    profile.religion && `Religion: ${profile.religion}`,
                    ...(profile.dietary || [])
                ].filter(Boolean)
            };
        });

        console.log('Formatted profiles:', formattedProfiles);

        res.render('roommate-finder', { 
            user: req.session.user,
            profiles: formattedProfiles
        });
    } catch (error) {
        console.error('Error fetching roommate profiles:', error);
        res.render('roommate-finder', { 
            user: req.session.user,
            profiles: [],
            error: 'Failed to load roommate profiles'
        });
    }
});

app.get('/create-roommate-profile', isAuthenticated, (req, res) => {
    const user = req.session.user;
    res.render('create-roommate-profile', { 
        user: {
            name: `${user.firstname} ${user.lastname}`,
            email: user.email,
            university: user.university
        }
    });
});

// Get roommate profiles
app.get('/api/roommate-profiles', async (req, res) => {
    try {
        const filters = req.query;
        let query = {};

        // Apply filters if they exist
        if (filters.university) {
            query.university = filters.university;
        }
        if (filters.studyLevel) {
            query.studyLevel = filters.studyLevel;
        }
        if (filters.religion) {
            query.religion = filters.religion;
        }
        if (filters.minBudget || filters.maxBudget) {
            query.budget = {};
            if (filters.minBudget) query.budget.$gte = parseInt(filters.minBudget);
            if (filters.maxBudget) query.budget.$lte = parseInt(filters.maxBudget);
        }
        if (filters.moveInDate) {
            query.moveInDate = { $gte: new Date(filters.moveInDate) };
        }

        // Get only roommate profiles from the RoommateCollection
        const profiles = await RoommateCollection.find(query).lean();

        if (!profiles || profiles.length === 0) {
            return res.json([]); // Return empty array if no roommate profiles found
        }

        // Transform profiles for response
        const transformedProfiles = profiles.map(profile => ({
            id: profile._id,
            username: profile.username,
            name: profile.name || profile.username,
            university: profile.university || 'Not specified',
            studyLevel: profile.studyLevel || 'Not specified',
            city: profile.city || 'Not specified',
            preferredAreas: profile.preferredAreas || [],
            budget: profile.budget || 'Not specified',
            moveInDate: profile.moveInDate || 'Not specified',
            cleanliness: profile.cleanliness || 'Not specified',
            schedule: profile.schedule || 'Not specified',
            smoking: profile.smoking || 'Not specified',
            profilePic: profile.profilePic || '/images/default-avatar.png'
        }));

        res.json(transformedProfiles);
    } catch (error) {
        console.error('Error fetching roommate profiles:', error);
        res.status(500).json({ error: 'Failed to fetch profiles' });
    }
});

// View full roommate profile
app.get('/roommate-profile/:username', isAuthenticated, async (req, res) => {
    try {
        // Find the roommate profile
        const roommateProfile = await RoommateCollection.findOne({ username: req.params.username });
        
        if (!roommateProfile) {
            return res.status(404).render("error", { 
                message: "Roommate profile not found",
                error: { status: 404, stack: "" }
            });
        }

        // Get the user's basic profile info as well
        const userProfile = await UserCollection.findOne({ username: req.params.username });

        res.render("userprofile", { 
            user: req.session.user,
            profileUser: userProfile,
            roommateProfile: roommateProfile,
            isRoommateProfile: true
        });
    } catch (error) {
        console.error("Error fetching roommate profile:", error);
        res.status(500).render("error", { 
            message: "Error fetching roommate profile",
            error: { status: 500, stack: process.env.NODE_ENV === 'development' ? error.stack : "" }
        });
    }
});

// Create roommate profile
app.post('/create-roommate-profile', isAuthenticated, async (req, res) => {
    try {
        console.log('Creating roommate profile for user:', req.session.user.username);
        console.log('Form data received:', req.body);

        // Check if user already has a profile
        const existingProfile = await RoommateCollection.findOne({ userId: req.session.user._id });
        if (existingProfile) {
            return res.status(400).json({ 
                success: false, 
                error: 'You already have a roommate profile' 
            });
        }

        // Convert form data to appropriate types and ensure all fields are included
        const profileData = {
            userId: req.session.user._id,
            username: req.session.user.username,
            name: `${req.session.user.firstname} ${req.session.user.lastname}`,
            email: req.session.user.email,
            profilePic: req.session.user.profilePic,
            age: parseInt(req.body.age) || null,
            nationality: req.body.nationality,
            university: req.body.university,
            'study-level': req.body['study-level'],
            gender: req.body.gender,
            religion: req.body.religion,
            'religious-preference': req.body['religious-preference'],
            dietary: Array.isArray(req.body.dietary) ? req.body.dietary : req.body.dietary ? [req.body.dietary] : [],
            languages: req.body.languages,
            cleanliness: req.body.cleanliness,
            schedule: req.body.schedule,
            smoking: req.body.smoking,
            budget: parseInt(req.body.budget) || null,
            'move-in-date': req.body['move-in-date'] ? new Date(req.body['move-in-date']) : null,
            duration: req.body.duration,
            bio: req.body.bio,
            interests: req.body.interests,
            'contact-method': req.body['contact-method'],
            'contact-info': req.body['contact-info']
        };

        console.log('Processed profile data:', profileData);

        // Validate required fields
        const requiredFields = ['university', 'study-level', 'gender', 'budget', 'move-in-date'];
        const missingFields = requiredFields.filter(field => {
            const value = field.includes('-') ? profileData[field] : profileData[field];
            return !value && value !== 0;
        });

        if (missingFields.length > 0) {
            return res.status(400).json({
                success: false,
                error: `Missing required fields: ${missingFields.join(', ')}`
            });
        }

        // Create the profile
        const newProfile = await RoommateCollection.create(profileData);
        console.log('Created profile:', newProfile);

        // Verify the profile was saved
        const savedProfile = await RoommateCollection.findById(newProfile._id).populate('userId');
        console.log('Saved profile:', savedProfile);

        res.json({ success: true });
    } catch (error) {
        console.error('Error creating roommate profile:', error);
        res.status(500).json({ 
            success: false, 
            error: error.message || 'Failed to create profile'
        });
    }
});

// Accept Friend Request
app.post("/accept-friend-request", isAuthenticated, async (req, res) => {
    try {
        const { senderId } = req.body;
        const receiverId = req.session.user._id;

        // Remove request from friendRequests
        await UserCollection.findByIdAndUpdate(receiverId, {
            $pull: { friendRequests: senderId }
        });

        // Add both users to each other's friends list
        await UserCollection.findByIdAndUpdate(receiverId, {
            $addToSet: { friends: senderId }
        });

        await UserCollection.findByIdAndUpdate(senderId, {
            $addToSet: { friends: receiverId }
        });

        res.json({ success: true });
    } catch (error) {
        console.error("Error accepting friend request:", error);
        res.status(500).json({ success: false });
    }
});

// Reject Friend Request
app.post("/reject-friend-request", isAuthenticated, async (req, res) => {
    try {
        const { senderId } = req.body;
        const receiverId = req.session.user._id;

        // Remove request from friendRequests
        await UserCollection.findByIdAndUpdate(receiverId, {
            $pull: { friendRequests: senderId }
        });

        res.json({ success: true });
    } catch (error) {
        console.error("Error rejecting friend request:", error);
        res.status(500).json({ success: false });
    }
});

// Get Friend Requests
app.get("/friend-requests", isAuthenticated, async (req, res) => {
    try {
        const user = await UserCollection.findById(req.session.user._id)
            .populate({ path: "friendRequests", model: UserCollection.modelName, select: "username profilePic" });
        
        res.json({ friendRequests: user.friendRequests });
    } catch (error) {
        console.error("Error fetching friend requests:", error);
        res.status(500).json({ success: false });
    }
});

// Get nearby users route
app.get('/get-nearby-users', isAuthenticated, async (req, res) => {
    try {
        const currentUser = await UserCollection.findOne({ username: req.session.user.username });
        
        if (!currentUser.location?.coordinates?.latitude || !currentUser.location?.coordinates?.longitude) {
            return res.json({ users: [] });
        }

        // Find all users except current user who have location enabled
        const nearbyUsers = await UserCollection.find({
            username: { $ne: currentUser.username },
            'location.coordinates.latitude': { $exists: true },
            'location.coordinates.longitude': { $exists: true },
            _id: { $nin: currentUser.friends || [] } // Exclude friends
        }).toArray();

        // Calculate distances and filter users within 10 miles
        const usersWithinRange = nearbyUsers
            .map(user => {
                const distance = calculateDistance(
                    currentUser.location.coordinates.latitude,
                    currentUser.location.coordinates.longitude,
                    user.location.coordinates.latitude,
                    user.location.coordinates.longitude
                );
                return { ...user, distance };
            })
            .filter(user => user.distance <= 10)
            .sort((a, b) => a.distance - b.distance)
            .map(user => ({
                _id: user._id,
                username: user.username,
                profilePic: user.profilePic,
                distance: user.distance
            }));

        res.json({ users: usersWithinRange });
    } catch (error) {
        console.error('Error getting nearby users:', error);
        res.status(500).json({ error: 'Failed to get nearby users' });
    }
});

// Search users endpoint
app.get("/api/search", async (req, res) => {
    try {
        const query = req.query.q;
        if (!query) {
            return res.json([]);
        }

        // Search for users where username matches the query pattern
        const users = await UserCollection.find({
            username: { $regex: query, $options: 'i' }  // case-insensitive search
        }).limit(10).select('username firstname lastname profilePic university').lean();

        // Format the results
        const results = users.map(user => ({
            name: user.username,
            type: user.university || 'Student',
            image: user.profilePic || '/images/default-avatar.png',
            url: `/userprofile/${user.username}`,  // Update URL format
            fullName: `${user.firstname || ''} ${user.lastname || ''}`.trim()
        }));

        res.json(results);
    } catch (error) {
        console.error('Search error:', error);
        res.status(500).json({ error: 'Search failed' });
    }
});

// Daily Life page route
app.get('/daily-life', (req, res) => {
    res.render('daily-life');
});

// Add supermarket API endpoint
app.get('/api/nearby-supermarkets', async (req, res) => {
    try {
        const { lat, lng } = req.query;
        
        // Simulated nearby supermarkets (in production, this would use a real API)
        const supermarkets = [
            { name: "Tesco", distance: "0.3 miles" },
            { name: "ASDA", distance: "0.5 miles" },
            { name: "Sainsbury's", distance: "0.7 miles" },
            { name: "Aldi", distance: "1.2 miles" },
            { name: "Lidl", distance: "1.5 miles" }
        ];
        
        res.json(supermarkets);
    } catch (error) {
        console.error('Error fetching nearby supermarkets:', error);
        res.status(500).json({ error: 'Failed to fetch nearby supermarkets' });
    }
});

// User profile route
app.get("/userprofile/:username", isAuthenticated, async (req, res) => {
    try {
        const profileUser = await UserCollection.findOne({ username: req.params.username });
        
        if (!profileUser) {
            return res.status(404).render("error", { 
                message: "User not found",
                error: { status: 404, stack: "" }
            });
        }

        res.render("userprofile", { 
            user: req.session.user,
            profileUser: profileUser
        });
    } catch (error) {
        console.error("Error fetching user profile:", error);
        res.status(500).render("error", { 
            message: "Error fetching user profile",
            error: { status: 500, stack: process.env.NODE_ENV === 'development' ? error.stack : "" }
        });
    }
});

// Get local updates
app.get('/api/local-updates', async (req, res) => {
    try {
        const { lat, lng } = req.query;
        const latitude = parseFloat(lat);
        const longitude = parseFloat(lng);

        if (isNaN(latitude) || isNaN(longitude)) {
            return res.status(400).json({ error: "Invalid coordinates" });
        }

        // Get updates within 50km radius
        const updates = [
            {
                category: "Events",
                title: "International Student Welcome Week",
                date: new Date(),
                excerpt: "Join us for a week of activities, workshops, and social events designed to help you settle into university life. Meet fellow students, learn about local culture, and get essential information about living in Glasgow.",
                link: "https://www.gla.ac.uk/events/",
                source: "University of Glasgow"
            },
            {
                category: "Housing",
                title: "Student Housing Fair 2024",
                date: new Date(),
                excerpt: "Find your perfect student accommodation at our annual Housing Fair. Meet approved landlords, get legal advice, and learn about your rights as a tenant. Special deals available for early birds!",
                link: "https://www.glasgowstudent.net/housing/",
                source: "Glasgow Student Housing"
            },
            {
                category: "Academic",
                title: "Extended Library Hours During Exam Period",
                date: new Date(),
                excerpt: "The University Library will be open 24/7 during the exam period. Additional study spaces, quiet zones, and group study rooms will be available. Book your spot in advance!",
                link: "https://www.gla.ac.uk/myglasgow/library/",
                source: "University Library"
            },
            {
                category: "Wellbeing",
                title: "Free Mental Health Support Services",
                date: new Date(),
                excerpt: "Access free counseling, stress management workshops, and wellbeing resources. Both online and in-person sessions available. Don't hesitate to reach out for support.",
                link: "https://www.gla.ac.uk/myglasgow/counselling/",
                source: "Student Counselling"
            },
            {
                category: "Career",
                title: "Graduate Job Fair - Spring 2024",
                date: new Date(),
                excerpt: "Connect with top employers, attend career workshops, and explore internship opportunities. Bring your CV for on-spot reviews by industry professionals.",
                link: "https://www.gla.ac.uk/myglasgow/careers/",
                source: "Career Services"
            },
            {
                category: "Social",
                title: "Cultural Exchange Night",
                date: new Date(),
                excerpt: "Experience diverse cultures through food, music, and performances. Share your culture and learn about others. All students welcome to participate or attend!",
                link: "https://www.glasgowunisrc.org/events",
                source: "Student Representative Council"
            },
            {
                category: "Support",
                title: "International Student Support Drop-in Sessions",
                date: new Date(),
                excerpt: "Get help with visa questions, banking setup, healthcare registration, and more. Experienced advisers available for one-to-one consultations.",
                link: "https://www.gla.ac.uk/international/support/",
                source: "International Student Support"
            }
        ];

        res.json(updates);
    } catch (error) {
        console.error("Error getting local updates:", error);
        res.status(500).json({ error: "Server error" });
    }
});

// Save user's location
app.post('/save-location', isAuthenticated, async (req, res) => {
    try {
        const { latitude, longitude } = req.body;
        
        if (isNaN(latitude) || isNaN(longitude)) {
            return res.status(400).json({ error: "Invalid coordinates" });
        }

        // Update user's location in the database
        await UserCollection.findByIdAndUpdate(req.session.user._id, {
            $set: {
                'location.coordinates': {
                    latitude,
                    longitude
                }
            }
        });

        res.json({ success: true });
    } catch (error) {
        console.error("Error saving location:", error);
        res.status(500).json({ error: "Server error" });
    }
});

// Visa & Immigration Resources
app.get('/api/visa-resources', async (req, res) => {
    try {
        const resources = {
            latestUpdates: [
                {
                    title: "Graduate Route Changes 2024",
                    date: "2024-03-01",
                    link: "https://www.gov.uk/graduate-visa",
                    summary: "Latest updates on the Graduate Route visa application process and eligibility criteria."
                },
                {
                    title: "Student Visa Work Rights",
                    date: "2024-02-15",
                    link: "https://www.ukcisa.org.uk/Information--Advice/Working/Student-work",
                    summary: "Updated guidelines on work restrictions during term time and holidays."
                }
            ],
            visaGuides: {
                studentVisa: {
                    title: "Student Visa Guide",
                    steps: [
                        "Check eligibility requirements",
                        "Prepare required documents",
                        "Apply online and pay fees",
                        "Book biometric appointment",
                        "Track application status"
                    ],
                    documents: [
                        "CAS Statement",
                        "Financial Evidence",
                        "English Language Qualification",
                        "Passport",
                        "Academic Qualifications"
                    ],
                    link: "https://www.gov.uk/student-visa"
                },
                graduateRoute: {
                    title: "Graduate Route Guide",
                    eligibility: [
                        "Complete UK degree",
                        "Valid student visa",
                        "Study in the UK",
                        "Successful course completion"
                    ],
                    benefits: [
                        "Work without sponsorship",
                        "2-year work period (3 years for PhD)",
                        "Switch to other visas",
                        "Self-employment allowed"
                    ],
                    link: "https://www.gov.uk/graduate-visa"
                },
                skilledWorker: {
                    title: "Skilled Worker Visa Guide",
                    requirements: [
                        "Job offer from licensed sponsor",
                        "Skill level RQF3 or above",
                        "Salary threshold",
                        "English language requirement"
                    ],
                    employerGuide: [
                        "Sponsorship license process",
                        "Compliance requirements",
                        "Cost breakdown",
                        "Timeline expectations"
                    ],
                    link: "https://www.gov.uk/skilled-worker-visa"
                }
            },
            workRights: {
                duringStudy: {
                    termTime: "20 hours per week maximum",
                    holidays: "Full-time work allowed",
                    restrictions: [
                        "No self-employment",
                        "No professional sports",
                        "No permanent full-time role"
                    ]
                },
                postStudy: {
                    graduateRoute: "Unrestricted work rights for 2-3 years",
                    skilledWorker: "Sponsored employment in eligible roles"
                }
            },
            usefulLinks: [
                {
                    title: "UKCISA",
                    url: "https://www.ukcisa.org.uk",
                    description: "Expert advice on student immigration"
                },
                {
                    title: "Home Office",
                    url: "https://www.gov.uk/browse/visas-immigration",
                    description: "Official UK government visa information"
                },
                {
                    title: "University Immigration Support",
                    url: "https://www.gla.ac.uk/international/support/",
                    description: "University's immigration advisory service"
                }
            ]
        };

        res.json(resources);
    } catch (error) {
        console.error("Error fetching visa resources:", error);
        res.status(500).json({ error: "Failed to fetch visa resources" });
    }
});

// Direct Message Routes
app.get("/directchat", isAuthenticated, (req, res) => {
    res.render("directchat", { 
        user: req.session.user,
        isChat: true // This highlights the chat nav item
    });
});

// Get user's friends
app.get("/api/friends", isAuthenticated, async (req, res) => {
    try {
        const user = await UserCollection.findById(req.session.user._id)
            .populate('friends', 'username profilePic');
        res.json(user.friends);
    } catch (error) {
        console.error("Error fetching friends:", error);
        res.status(500).json({ error: "Failed to fetch friends" });
    }
});

// Get recent chats
app.get("/api/recent-chats", isAuthenticated, async (req, res) => {
    try {
        const username = req.session.user.username;

        // Get recent messages
        const recentMessages = await DirectMessage.aggregate([
            {
                $match: {
                    $or: [{ from: username }, { to: username }]
                }
            },
            {
                $sort: { date: -1 }
            },
            {
                $group: {
                    _id: {
                        $cond: [
                            { $eq: ["$from", username] },
                            "$to",
                            "$from"
                        ]
                    },
                    lastMessage: { $first: "$text" },
                    date: { $first: "$date" }
                }
            }
        ]);

        // Get user details for each chat
        const chatPromises = recentMessages.map(async (chat) => {
            const otherUser = await UserCollection.findOne(
                { username: chat._id },
                { username: 1, profilePic: 1 }
            );
            return {
                username: otherUser.username,
                profilePic: otherUser.profilePic,
                lastMessage: chat.lastMessage,
                date: chat.date
            };
        });

        const chats = await Promise.all(chatPromises);
        res.json(chats);
    } catch (error) {
        console.error("Error fetching recent chats:", error);
        res.status(500).json({ error: "Failed to fetch recent chats" });
    }
});

// Get chat history with a specific user
app.get("/api/chat-history/:username", isAuthenticated, async (req, res) => {
    try {
        const currentUser = req.session.user.username;
        const otherUser = req.params.username;

        const messages = await DirectMessage.find({
            $or: [
                { from: currentUser, to: otherUser },
                { from: otherUser, to: currentUser }
            ]
        })
        .sort({ date: 1 })
        .limit(50);  // Limit to last 50 messages

        res.json(messages);
    } catch (error) {
        console.error("Error fetching chat history:", error);
        res.status(500).json({ error: "Failed to fetch chat history" });
    }
});

// Mark messages as read
app.post("/api/mark-messages-read", isAuthenticated, async (req, res) => {
    try {
        const { fromUser } = req.body;
        await DirectMessage.updateMany(
            {
                from: fromUser,
                to: req.session.user.username,
                read: false
            },
            {
                $set: { read: true }
            }
        );
        res.json({ success: true });
    } catch (error) {
        console.error("Error marking messages as read:", error);
        res.status(500).json({ error: "Failed to mark messages as read" });
    }
});

// Send a direct message
app.post("/api/send-message", isAuthenticated, async (req, res) => {
    try {
        const { to, text } = req.body;
        const from = req.session.user.username;

        // Create new message
        const message = new DirectMessage({
            from,
            to,
            text,
            date: new Date(),
            read: false
        });

        await message.save();

        // Emit to recipient if they're online
        const recipientSocket = activeUsers.get(to);
        if (recipientSocket) {
            io.to(recipientSocket).emit('new_message', {
                from,
                text,
                date: new Date()
            });
        }

        res.json({ success: true });
    } catch (error) {
        console.error("Error sending message:", error);
        res.status(500).json({ error: "Failed to send message" });
    }
});

// Send friend request API endpoint
app.post("/api/friend-request", isAuthenticated, async (req, res) => {
    try {
        const { userId } = req.body;
        const senderId = req.session.user._id;

        // Validate that the target user exists
        const targetUser = await UserCollection.findById(userId);
        if (!targetUser) {
            return res.status(404).json({ 
                success: false, 
                message: "User not found" 
            });
        }

        // Check if request already exists
        if (targetUser.friendRequests.includes(senderId)) {
            return res.json({ 
                success: false, 
                message: "Friend request already sent" 
            });
        }

        // Check if they are already friends
        if (targetUser.friends.includes(senderId)) {
            return res.json({ 
                success: false, 
                message: "You are already friends with this user" 
            });
        }

        // Add request to target user's friendRequests
        await UserCollection.findByIdAndUpdate(userId, {
            $addToSet: { friendRequests: senderId }
        });

        res.json({ 
            success: true,
            message: "Friend request sent successfully" 
        });
    } catch (error) {
        console.error("Error sending friend request:", error);
        res.status(500).json({ 
            success: false, 
            message: "Failed to send friend request" 
        });
    }
});

// Get user's location state
app.get("/api/user-location", isAuthenticated, async (req, res) => {
    try {
        const user = await UserCollection.findOne({ username: req.session.user.username });
        if (user && user.location && user.location.city) {
            res.json(user.location);
        } else {
            res.json(null);
        }
    } catch (error) {
        console.error("Error getting user location:", error);
        res.status(500).json({ error: "Failed to get user location" });
    }
});

server.listen(3000, () => {
    console.log("Server running on port 3000");
});




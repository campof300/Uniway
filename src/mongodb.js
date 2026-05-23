const mongoose = require("mongoose");

// Add connection logging
mongoose.connection.on('connected', () => {
    console.log('MongoDB connected successfully');
});

mongoose.connection.on('error', (err) => {
    console.error('MongoDB connection error:', err);
});

mongoose.connection.on('disconnected', () => {
    console.log('MongoDB disconnected');
});

mongoose.connect("mongodb://localhost:27017/LoginSignUpDB")
    .then(() => console.log("✅ MongoDB Connected"))
    .catch((error) => console.error("❌ MongoDB Connection Failed:", error));

// Define Comment Schema
const CommentSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "LogInCollection1" },
    username: String,
    profilePic: String,
    text: String,
    date: { type: Date, default: Date.now }
});

// Define Post Schema
const PostSchema = new mongoose.Schema({
    image: String,
    caption: String,
    location: String,
    likes: [{ type: mongoose.Schema.Types.ObjectId, ref: "LogInCollection1" }],
    comments: [CommentSchema],
    date: { type: Date, default: Date.now }
});

// Define Roommate Profile Schema
const RoommateProfileSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "LogInCollection1", required: true },
    username: { type: String, required: true },
    name: String,
    email: String,
    age: Number,
    nationality: String,
    university: String,
    'study-level': String,
    gender: String,
    religion: String,
    'religious-preference': String,
    dietary: [String],
    languages: String,
    cleanliness: String,
    schedule: String,
    smoking: String,
    budget: Number,
    'move-in-date': Date,
    duration: String,
    bio: String,
    interests: String,
    'contact-method': String,
    'contact-info': String,
    profilePic: String,
    createdAt: { type: Date, default: Date.now }
});

// Define User Schema
const LogInSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    firstname: { type: String, required: true },
    lastname: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    bio: { type: String, default: "" },
    profilePic: { type: String, default: "/images/default-avatar.png" },
    location: {
        city: { type: String, default: "" },
        country: { type: String, default: "" },
        coordinates: {
            latitude: { type: Number },
            longitude: { type: Number }
        }
    },
    posts: [PostSchema],
    friends: [{ type: mongoose.Schema.Types.ObjectId, ref: "LogInCollection1" }],
    friendRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: "LogInCollection1" }]
});

// Connect to the collections
const UserCollection = mongoose.model("LogInCollection1", LogInSchema);
const RoommateCollection = mongoose.model("RoommateProfiles", RoommateProfileSchema);

module.exports = {
    UserCollection,
    RoommateCollection
};

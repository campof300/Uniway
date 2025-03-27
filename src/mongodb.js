const mongoose = require("mongoose");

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
    university: String,
    studyLevel: String,
    city: String,
    preferredAreas: [String],
    budget: Number,
    moveInDate: Date,
    cleanliness: String,
    schedule: String,
    smoking: String,
    religion: String,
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

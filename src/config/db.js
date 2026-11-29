const mongoose = require("mongoose");

let isConnected = false;

async function connectToDatabase() {
  if (isConnected && mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error("MONGO_URI environment variable is not defined");
  }

  const isCloudRun = Boolean(process.env.K_SERVICE);
  // Keep Lambda connection pool minimal (1) while giving Cloud Run concurrency (40) headroom (5)
  await mongoose.connect(mongoUri, {
    serverSelectionTimeoutMS: 5000,
    maxPoolSize: isCloudRun ? 5 : 1,
    minPoolSize: 1,
    socketTimeoutMS: 20000,
    connectTimeoutMS: 5000,
    maxIdleTimeMS: 15000, // Reclaim idle connection slots quickly
  });

  isConnected = true;
  return mongoose.connection;
}

module.exports = { connectToDatabase };

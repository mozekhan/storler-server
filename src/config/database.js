const mongoose = require('mongoose');
const logger = require('../utils/logger');


class Database {
  constructor() {
    this._isConnected = false;
  }

  async connect() {
    if (this.isConnected) {
      logger.info('Using existing database connection');
      return;
    }

    try {
      const options = {
        useNewUrlParser: true,
        useUnifiedTopology: true,
        maxPoolSize: 10,
        minPoolSize: 2,
        socketTimeoutMS: 45000,
        serverSelectionTimeoutMS: 5000,
        family: 4,
        retryWrites: true,
        retryReads: true
      };

      await mongoose.connect(process.env.MONGODB_URI, options);
      
      this._isConnected = true;
      logger.info('MongoDB connected successfully');

      // Handle connection events
      mongoose.connection.on('error', (error) => {
        logger.error('MongoDB connection error:', error);
        this._isConnected = false;
      });

      mongoose.connection.on('disconnected', () => {
        logger.warn('MongoDB disconnected');
        this._isConnected = false;
      });

      mongoose.connection.on('reconnected', () => {
        logger.info('MongoDB reconnected');
        this._isConnected = true;
      });

      // Graceful shutdown
      process.on('SIGINT', async () => {
        await this.disconnect();
        process.exit(0);
      });

    } catch (error) {
      logger.error('MongoDB connection failed:', error);
      throw error;
    }
  }

  async disconnect() {
    if (this._isConnected) {
      await mongoose.disconnect();
      this._isConnected = false;
      logger.info('MongoDB disconnected');
    }
  }

  getConnection() {
    return mongoose.connection;
  }

  isConnected() {
    return this._isConnected;
  }
}

module.exports = new Database();
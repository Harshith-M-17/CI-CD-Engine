const mongoose = require('mongoose');

const buildSchema = new mongoose.Schema({
  repoUrl: {
    type: String,
    required: true,
    trim: true,
  },
  status: {
    type: String,
    enum: ['in-progress', 'success', 'failed'],
    default: 'in-progress',
  },
  logs: {
    type: String,
    default: '',
  },
  steps: {
    clone: {
      status: {
        type: String,
        enum: ['pending', 'success', 'failure'],
        default: 'pending',
      },
      logs: {
        type: String,
        default: '',
      },
    },
    build: {
      status: {
        type: String,
        enum: ['pending', 'success', 'failure'],
        default: 'pending',
      },
      logs: {
        type: String,
        default: '',
      },
    },
    test: {
      status: {
        type: String,
        enum: ['pending', 'success', 'failure', 'skipped'],
        default: 'pending',
      },
      logs: {
        type: String,
        default: '',
      },
    },
    deploy: {
      status: {
        type: String,
        enum: ['pending', 'success', 'failure'],
        default: 'pending',
      },
      logs: {
        type: String,
        default: '',
      },
    },
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

// Update the updatedAt timestamp before saving
buildSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

const Build = mongoose.model('Build', buildSchema);

module.exports = Build;

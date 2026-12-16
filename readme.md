# TEZZ BOLL Backend

Backend for **TEZZ BOLL**, a mobile app for booking football pitches in Uzbekistan. Players find a pitch, book a time slot and pay online; pitch owners manage their stadiums, bookings and payouts.

The app is live on Google Play and processes real payments through Click and Payme.

## Tech stack

- Node.js, Express
- MongoDB (Mongoose)
- JWT authentication
- Click and Payme payment integration (server-side payment confirmation)
- Telegram bot
- Push notifications
- PM2 on a Linux server

## Features

- User registration, login and phone verification
- Stadium (pitch) management for owners
- Booking, cancellation requests and refunds
- Online payments with Click and Payme, transactions and owner payouts
- Coupons
- In-app chat between players and owners
- Notifications and booking reminders
- Admin panel endpoints and analytics
- Rate limiting and centralized error handling

## Project structure

    config/        Database connection
    controllers/   Request handlers (auth, booking, payment, payout, stadium, chat, admin, analytics...)
    middleware/    Auth, rate limiting, error handling
    models/        Mongoose models (User, Stadium, Booking, Transaction, Payout, Coupon...)
    routes/        API routes
    services/      Notifications, reminders, Telegram bot
    scripts/       Admin and maintenance scripts
    utils/         Helpers
    public/        Privacy policy and terms pages
    server.js      Entry point

## Getting started

    npm install
    cp .env.example .env   # fill in your own values
    node server.js

Environment variables are listed in .env.example (PORT, MONGO_URI, JWT_SECRET, Payme, Click and SMS settings). Real keys are never committed.

## Author

Abbos Choriyev

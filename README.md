# wifiThermometer
This is a Node.js app to have a backend and a frontend to visualize temperatur logs.

### Run the server continuously

Install "forever" globally
`npm install -g forever`

Start the application
`forever start server.js`

Keep the application running after server restarts, save it
`forever save`

### Deploy with Docker on a Raspberry Pi 5 (64-bit OS)

Build the image on the PC and export it
```
docker build --platform linux/arm64 -t wifithermometer:latest .
docker save wifithermometer:latest | gzip > dist/wifithermometer-arm64.tar.gz
```

Copy the archive and `docker-compose.yml` into a folder on the Pi, then run there
```
docker load -i wifithermometer-arm64.tar.gz
docker compose up -d --no-build
```

Samples are stored in `database/data` next to `docker-compose.yml`.
Set `SERVER_URL` in the sketch's `secrets.h` to the address of the Pi and flash the board again.

### Sensor board

ESP8266 (NodeMCU) with a DHT22: ground to `G`, supply to `D2`, data to `D1`.
The supply is connected to `D2` instead of `3V`, so that the firmware can power-cycle a hanging sensor.

After repeated failures the board resets the sensor, the WiFi connection and finally itself.
`GET /diagnostics` lists the latest status messages of the board, newest first.

Results:
 - Kühlschrankregelung alle 13 Minuten 5,3 - 4,7 Grad
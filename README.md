# CampusLog

A beginner-friendly React Native app for a student to keep their own profile details, attendance, and six-semester marks. Built with Expo SDK 58, AsyncStorage, and Expo ImagePicker. Each account opens its own records; the app has no shared student directory.

## Run on Android

1. Install Node.js LTS (SDK 58 requires Node 22.13 or newer) and install Expo Go on the Android phone.
2. From this folder run `npm install` and `npx expo install --fix`.
3. Run `npx expo start`, then scan the QR code with Expo Go. Phone and computer should be on the same Wi-Fi network.

Create a local account using only an email address and password, then add student details later in My Profile. Profile details, selected profile photo URI, semester marks, and attendance are stored on the device. Semester percentage is calculated from the total earned marks divided by the total possible marks, so 50-mark and 100-mark subjects work together. Semester marks auto-save as they are edited; the Save details button also saves and closes the form. Adding a subject commits current entries and opens another row. Cloud authentication and sync are planned for the final phase; until then, local accounts are stored only on this device.

## Build an installable Android APK

Expo Application Services (EAS) can create an APK in the cloud. Install EAS CLI with `npm install --global eas-cli`, sign in to an Expo account with `eas login`, then run `eas build --platform android --profile preview`. The `preview` profile is already configured to produce an APK. The EAS build service requires an Expo account. Alternatively, an Android SDK and Java JDK are needed for a local native build.

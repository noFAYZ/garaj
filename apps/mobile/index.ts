/*
 * The app's entry. The background sync's task is defined first, as the bundle loads: launched by
 * the system with the app closed, no screen mounts, and a task defined in one would not exist.
 */
import './lib/background-sync';
import 'expo-router/entry';

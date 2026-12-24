import { createBrowserRouter, redirect } from "react-router";
import HomePage from "./screens/HomePage";
import WelcomeScreen from "./screens/WelcomeScreen";
import UserVerification from "./screens/UserVerification";
import MeasurementInstructions from "./screens/MeasurementInstructions";
import TemperatureMeasurement from "./screens/TemperatureMeasurement";
import BloodPressureHeartRate from "./screens/BloodPressureHeartRate";
import BloodPressureMeasurement from "./screens/BloodPressureMeasurement";
import { HeightMeasurement, WeightMeasurement } from "./screens/HeightWeightMeasurement";
import MeasurementSelection from "./screens/MeasurementSelection";
import ResultsSummary from "./screens/ResultsSummary";
import PatientRegistration from "./screens/PatientRegistration";
import PatientRecords from "./screens/PatientRecords";
import PatientHistory from "./screens/PatientHistory";
import PhoneHistory from "./screens/PhoneHistory";
import AdminLogin from "./screens/AdminLogin";
import AdminGuard from "./components/AdminGuard";

export const router = createBrowserRouter([
  {
    path: "/phone-history",
    Component: PhoneHistory,
  },
  {
    path: "/",
    Component: HomePage,
  },
  { path: "/admin/login", Component: AdminLogin },
  {
    path: "/admin",
    Component: AdminGuard,
    children: [
      { index: true, loader: () => redirect("/admin/qr") },
      { path: "qr", Component: PatientRegistration },
      { path: "register", loader: () => redirect("/admin/qr") },
      { path: "records", Component: PatientRecords },
      { path: "*", loader: () => redirect("/admin/qr") },
    ],
  },
  {
    path: "/kiosk",
    Component: WelcomeScreen,
  },
  {
    path: "/verify",
    Component: UserVerification,
  },
  {
    path: "/instructions",
    Component: MeasurementInstructions,
  },
  {
    path: "/history",
    Component: PatientHistory,
  },
  {
    path: "/measurements",
    Component: MeasurementSelection,
  },
  {
    path: "/temperature",
    Component: TemperatureMeasurement,
  },
  {
    path: "/blood-pressure",
    Component: BloodPressureMeasurement,
  },
  {
    path: "/heart-rate",
    Component: BloodPressureHeartRate,
  },
  {
    path: "/weight",
    Component: WeightMeasurement,
  },
  {
    path: "/height",
    Component: HeightMeasurement,
  },
  // Preserve an old in-progress bookmark without restoring the fixed sequence.
  {
    path: "/height-weight",
    loader: () => redirect("/measurements"),
  },
  {
    path: "/results",
    Component: ResultsSummary,
  },
  // Do not show React Router's developer error page to kiosk users.
  {
    path: "*",
    loader: () => redirect("/"),
  },
]);

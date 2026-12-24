import { useNavigate } from "react-router";
import BloodPressurePrototype from "../components/BloodPressurePrototype";

/** BP is optional; the patient returns to the measurement chooser afterward. */
export default function BloodPressureMeasurement() {
  const navigate = useNavigate();
  return <BloodPressurePrototype onContinue={() => navigate("/measurements")} />;
}

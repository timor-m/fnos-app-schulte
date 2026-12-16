import { definePlugin } from "nitro";
import { requestFeedbackService } from "../services/feedback";

export default definePlugin(() => {
  void requestFeedbackService("feedbacks?page=1&pageSize=1").catch(() => {});
});

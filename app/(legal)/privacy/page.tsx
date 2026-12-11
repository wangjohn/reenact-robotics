import type { Metadata } from "next";
import { Contact, Legal } from "@/components/Legal";

export const metadata: Metadata = { title: "Privacy Policy · Reenact Robotics", description: "What Reenact Robotics collects, why, and who it is shared with." };

export default function PrivacyPage() {
  return (
    <Legal title="Privacy Policy">
      <p>
        Reenact Robotics (&ldquo;Reenact&rdquo;, &ldquo;we&rdquo;) runs the website and app at reenactrobotics.com. Reenact is an early, invite-only
        prototype: you show it a video of a task, and it works out how a robot can do that task and runs it in a simulation. This page says what we
        collect, why, and who else handles it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account details.</strong> Your name and email address. If you create a password, we store it only in hashed form. If you sign in
          with Google or GitHub, we receive your name, email address, and profile picture from them, and nothing else. We never see your Google or
          GitHub password.
        </li>
        <li>
          <strong>Organizations and invitations.</strong> The organizations you belong to, your role in each, and the email addresses of people you
          invite.
        </li>
        <li>
          <strong>What you give Reenact to work on.</strong> The videos you upload, the instructions you type, your answers to its questions, and
          your corrections.
        </li>
        <li>
          <strong>What Reenact makes for you.</strong> Scenes, skills, simulation runs and their results, and a record of each teaching session.
        </li>
        <li>
          <strong>Usage records.</strong> How much model usage each organization has consumed, so that spending limits can be enforced.
        </li>
        <li>
          <strong>Technical data.</strong> Your IP address and browser type, kept with your sign-in session and in server logs.
        </li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To sign you in and keep your account and organization secure.</li>
        <li>To do what you ask: study your video, build a scene, write a skill, and test it in simulation.</li>
        <li>To send emails the service needs, such as sign-in codes, password resets, and invitations.</li>
        <li>To enforce spending limits, prevent abuse, and find and fix problems.</li>
      </ul>
      <p>We do not sell your data, show ads, or use your data for advertising. We do not use your data to train AI models.</p>

      <h2>Signing in with Google</h2>
      <p>
        When you sign in with Google, Reenact asks only for your basic profile: your name, email address, and profile picture. We do not ask for
        access to your Gmail, Drive, contacts, or any other Google data.
      </p>
      <ul>
        <li>
          <strong>Use.</strong> Only to create your account, sign you in, show your name to you and to members of your organization, and send you
          the emails the service needs.
        </li>
        <li>
          <strong>Sharing.</strong> Only with the hosting provider that stores it for us and the email provider that delivers our messages to you.
          It is not sent to Anthropic, not sold, and not used for advertising or to train AI models.
        </li>
        <li>
          <strong>Protection.</strong> It is encrypted in transit and stored on a server only we can access.
        </li>
        <li>
          <strong>Deletion.</strong> We keep it until you ask us to delete your account, as described below.
        </li>
      </ul>

      <h2>Who else handles your data</h2>
      <p>Reenact relies on a small number of other companies. Each receives only what it needs for its job.</p>
      <ul>
        <li>
          <strong>Anthropic.</strong> Reenact uses Anthropic&rsquo;s Claude models to understand your videos and write skills. Frames from your
          videos, your instructions, your answers, and pictures of the simulation are sent to Anthropic&rsquo;s API for processing. Your
          name and email address are not. Anthropic&rsquo;s commercial terms do not allow it to train its models on this data.
        </li>
        <li>
          <strong>OVHcloud.</strong> Hosts the server and database where your account and everything you upload or create is stored.
        </li>
        <li>
          <strong>Resend.</strong> Delivers our emails, so it receives your email address and the content of each message.
        </li>
        <li>
          <strong>Google and GitHub.</strong> Confirm who you are, if you choose to sign in with them.
        </li>
      </ul>
      <p>
        These companies may process data in the United States and other countries. We may also disclose data if the law requires it, or to protect
        the service and the people who use it.
      </p>

      <h2>Sharing inside the app</h2>
      <p>
        Everything you upload or create belongs to an organization. Other members of that organization can see it. Members of other organizations
        cannot.
      </p>

      <h2>Cookies</h2>
      <p>
        Reenact uses only the cookies it needs to work: one that keeps you signed in, and one that remembers an access link if you were given one.
        Your browser also remembers a few display preferences locally. We do not use analytics or advertising trackers.
      </p>

      <h2>How long we keep it</h2>
      <p>
        We keep your account and your content until you ask us to delete them, or until the prototype is shut down. Because Reenact is a
        prototype, we may also delete content or reset the service without notice, so keep your own copies of anything important.
      </p>

      <h2>Your choices</h2>
      <p>
        You can ask us for a copy of your data, to correct it, or to delete your account and everything in it by emailing <Contact />. We will act on
        your request within 30 days. If you are the only member of an organization, deleting your account deletes its videos, skills, and runs too. Depending on where you live, you may have further rights under local law, and we will honor them.
      </p>

      <h2>Videos of other people</h2>
      <p>
        Please upload only videos you have the right to share. Avoid videos that show identifiable people who have not agreed to it. A video of
        hands and objects on a table is all Reenact needs.
      </p>

      <h2>Security</h2>
      <p>
        Data is encrypted in transit, passwords are hashed, and each organization&rsquo;s data can be seen only by its members. No system
        is perfectly secure, and this is a prototype, so please do not upload anything sensitive or confidential.
      </p>

      <h2>Children</h2>
      <p>Reenact is for adults. It is not meant for anyone under 18, and we do not knowingly collect data from children.</p>

      <h2>Changes</h2>
      <p>
        If this policy changes, we will post the new version here and update the date at the top. If a change affects how we use your data in an
        important way, we will also tell you by email.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or requests: <Contact />.
      </p>
    </Legal>
  );
}

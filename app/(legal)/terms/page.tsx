import type { Metadata } from "next";
import Link from "next/link";
import { Contact, Legal } from "@/components/Legal";

export const metadata: Metadata = { title: "Terms of Service · Reenact Robotics", description: "The terms for using Reenact Robotics." };

export default function TermsPage() {
  return (
    <Legal title="Terms of Service">
      <p>
        These terms cover your use of the website and app at reenactrobotics.com, run by Reenact Robotics (&ldquo;Reenact&rdquo;, &ldquo;we&rdquo;).
        By creating an account or using the service, you agree to them. If you do not agree, please do not use the service.
      </p>

      <h2>An early prototype</h2>
      <p>
        Reenact is an invite-only prototype. It may change, break, lose data, or be switched off at any time without notice. Please keep your own
        copies of anything you care about.
      </p>

      <h2>Your account</h2>
      <ul>
        <li>You need an invitation or an access link to create an account, and you must be at least 18.</li>
        <li>Give accurate details, keep your sign-in details to yourself, and tell us if you think someone else has used your account.</li>
        <li>You are responsible for what happens under your account, and for the people you invite to your organization.</li>
      </ul>

      <h2>Your content</h2>
      <p>
        The videos, instructions, and corrections you give Reenact remain yours. You give us permission to store and process them, including by
        sending them to the providers named in our <Link href="/privacy">Privacy Policy</Link>, only in order to run the service for you. You
        confirm that you have the right to upload what you upload.
      </p>
      <p>
        The skills Reenact writes for you from your content are yours to use and download. Similar videos can lead to similar skills, so a skill
        written for you may resemble one written for someone else.
      </p>

      <h2>Acceptable use</h2>
      <p>Please do not:</p>
      <ul>
        <li>upload anything unlawful, anything you do not have the right to share, or videos of identifiable people who have not agreed to it;</li>
        <li>try to get around spending limits, access controls, or other safeguards, or reach another organization&rsquo;s data;</li>
        <li>probe, overload, or disrupt the service, or use it through automated means we have not agreed to;</li>
        <li>use the service to build anything meant to harm people.</li>
      </ul>

      <h2>Simulation only</h2>
      <p>
        Reenact tests skills in a simulation. A skill that works in simulation has not been validated on a physical robot. If you run anything
        Reenact produces on real hardware, you do so at your own risk and are responsible for doing it safely.
      </p>

      <h2>AI output</h2>
      <p>
        Reenact uses AI models. What it writes and says can be wrong or incomplete, so check it before you rely on it.
      </p>

      <h2>Limits and availability</h2>
      <p>
        The service is free during the prototype. Each organization has a usage limit, and teaching pauses when it is reached. We may change
        limits, and we do not promise that the service will be available at any particular time.
      </p>

      <h2>Our materials</h2>
      <p>
        The Reenact name, logo, website, and software belong to us or our licensors. These terms do not give you rights in them beyond using the
        service as intended.
      </p>

      <h2>Ending access</h2>
      <p>
        You can stop using Reenact at any time and ask us to delete your account by emailing <Contact />. We may suspend or close an account that
        breaks these terms or puts the service or other people at risk.
      </p>

      <h2>No warranties</h2>
      <p>
        The service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;, without warranties of any kind, whether express or implied,
        including fitness for a particular purpose and non-infringement.
      </p>

      <h2>Limit of liability</h2>
      <p>
        To the fullest extent the law allows, Reenact will not be liable for indirect, incidental, special, or consequential damages, or for lost
        data or profits, arising from your use of the service. Our total liability for any claim is limited to 100 US dollars.
      </p>

      <h2>Governing law</h2>
      <p>
        These terms are governed by the laws of the State of California, USA, without regard to its conflict of law rules. Any dispute will be
        handled in the state or federal courts located in California. If part of these terms cannot be enforced, the rest still applies.
      </p>

      <h2>Changes</h2>
      <p>
        We may update these terms. We will post the new version here and update the date at the top. If you keep using the service after a change,
        you accept the new terms.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about these terms: <Contact />.
      </p>
    </Legal>
  );
}

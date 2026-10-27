"use client";
import Link from "next/link";
import {ArrowLeft} from "lucide-react";
import {ProfileSettings} from "./ProfileSettings";
import {DemoPrivateNotice,useAdminReadOnly} from "./AdminAccess";
export function AuthenticationSettings(){const readOnly=useAdminReadOnly();return <section><Link href="/admin/settings" className="webhook-back"><ArrowLeft size={15} aria-hidden="true"/> Settings</Link>{readOnly?<DemoPrivateNotice title="Authentication settings are private"/>:<ProfileSettings authenticationOnly/>}</section>;}

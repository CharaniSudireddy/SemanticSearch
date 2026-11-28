# Docker: What Is a Container, and How Docker Isolates Workloads

### What you'll learn

- Explain the problem containers solve, and what a container is
- Tell a container apart from a virtual machine
- Describe an image as an immutable, layered package a container starts from
- Read an image name such as `docker.io/library/node:22-slim` as a registry, a repository, and a tag
- Recognize Docker Official Images, Docker Hardened Images, and Verified Publisher images on Docker Hub

The terminals below are simulated. Nothing runs on your machine, and each one starts from the state the guide has reached at that point.

Say you join a team that builds a to-do app. It has a Node.js backend, a React frontend, and a database. Before you can work on it, you need the right version of Node.js, the right database, and every library the app depends on.

Then the questions start. Is your Node.js the same version as your teammates’? As the CI server’s? As production’s? What happens to the other project on your laptop that needs an older Node.js? Each difference is a chance for the app to work on one machine and fail on another.

Containers fix this by packaging an app together with everything it needs to run, so it runs the same way on every machine that has Docker. This guide explains what a container is, what an image is, and where images come from. It doesn’t ask you to run anything; when you’re ready to, the next guide has you run the to-do app yourself.

### What a container is

Watch What is a container?

Prefer to watch? This short video covers the same idea. It predates this guide and finishes by running a different sample app from Docker Desktop’s dashboard.

A **container** is an ordinary process on your computer, such as a Node.js server, that runs in isolation. It gets:

- **Its own filesystem.** The container sees only the files it was started with: its own operating system files, its own Node.js, its own libraries. It can’t see your files, and your other projects can’t see its files.
- **Its own view of the system.** It sees its own processes, its own network interfaces, and its own hostname, not the rest of your machine’s.
- **Limits you can set.** You can cap how much memory and CPU it uses.

Because everything the app needs is inside, a container doesn’t depend on what is installed on your machine. Your to-do app’s backend can run on Node.js 22 in one container while another project runs on an older Node.js in another, and neither knows the other exists. Delete a container and nothing else on your machine changes.

You’ll usually run one container for each part of an app: one for the backend, one for the database. Each is started, stopped, and replaced on its own.

#### Containers versus virtual machines

A **virtual machine** (VM) also isolates software, but it does so by pretending to be a whole computer. Every VM boots its own complete operating system, including its own kernel, the core of the operating system that talks to the hardware.

A container doesn’t. It’s still a process, so every container on a machine shares that machine’s kernel. There is no operating system to boot, which is why a container starts in about a second and why one machine can run many of them.

The trade-off is that a VM’s isolation is stronger: containers that share a kernel are separated by that kernel, while VMs are separated by the hardware boundary the hypervisor creates.

In practice, you’ll often use both. Cloud servers are usually VMs that run many containers each. And on macOS and Windows, Docker Desktop runs your Linux containers inside a small Linux VM that it manages for you, because Linux containers need a Linux kernel to share.

### What an image is

Watch What is an image?

Prefer to watch? This video explains images and their layers. It predates this guide and explores an image in Docker Desktop’s Images view.

If a container is an isolated process with its own filesystem, where do those files come from? From an **image**.

An image is a package of everything a container needs to start: the operating system files, the language runtime, the app’s dependencies and code, and settings such as which command to run. An image for the to-do app holds Node.js, the app’s `node_modules`, and its source, and says “run `node src/index.js`.”

Two properties make images useful:

- **Images are immutable.** Once built, an image never changes. Ten containers started from the same image start from exactly the same files, today or next month. To change an image, you build a new one.
- **Images are made of layers.** Each layer is a set of file changes: add these files, change those. A Node.js image is a Debian base layer plus a few layers that add Node.js. An image for your app starts from that and adds layers with your dependencies and code, so you never package Node.js yourself.

When a container starts, it uses the image’s layers as they are and adds one thin **writable layer** of its own on top. Anything the running app writes, such as a new to-do in its database, goes into that writable layer, never into the image.

This explains two things you’ll run into early:

- **One image, many containers.** Containers don’t copy the image. They share its layers, so starting a second container from the same image is cheap.
- **Removing a container removes what it wrote.** The writable layer belongs to the container. Delete the container and the to-dos you added go with it. To keep data, you store it outside the container; see Keep data with volumes and bind mounts.

Layers are also shared between images. Every image built on the same Debian base stores that base layer once, and downloads it once.

You build your own images from a recipe called a **Dockerfile**. The next path starts there, in Write your first Dockerfile, and How image layers and the build cache work goes further into layers.

### Where images come from

Images are built once and then shared, so there has to be somewhere to share them. That’s a **registry**: a service that stores images so anyone with access can pull them. **Docker Hub** (`docker.io`) is Docker’s public registry and the default one. If you don’t name a registry, Docker uses Docker Hub. Other registries include GitHub Container Registry, Amazon ECR, Azure Container Registry, and Google Artifact Registry, and companies often run their own.

Three words get mixed up here, so it’s worth pulling them apart:

- A **registry** is the service, such as Docker Hub.
- A **repository** is one named collection of images inside a registry, usually for one app. `library/node` holds Node.js images. A team’s `mobywhale/todo-app` would hold theirs.
- A **tag** names one image inside a repository, usually a version or variant: `22`, `22-slim`, `1.0`, `latest`. One image can carry several tags.

Put together, those parts make an image’s full name:

Part | In `docker.io/library/node:22-slim` | If you leave it out
Registry | `docker.io` | Docker uses Docker Hub
Repository | `library/node` | Required
Tag | `22-slim` | Docker uses `latest`

The first part of a repository name is its **namespace**: a Docker Hub user or organization, such as `mobywhale`. Docker Official Images live in the special `library` namespace, which you can leave out too. That’s why `node:22-slim` and `docker.io/library/node:22-slim` are the same image.

You can see all of this in one command. `docker pull` downloads an image from a registry without running it. The terminal below is a simulation of a real run: select the command to see what it prints. To try it on your own machine, you need Docker Desktop or Docker Engine.

Your machine

```
docker pull node:24-slim
```

```
24-slim: Pulling from library/node
9130dcb32e62: Pull complete
41b2195c3553: Already exists
80ce8e2829e2: Pull complete
98193c322145: Pull complete
f0255b2bdd97: Pull complete
Digest: sha256:55fb5f5a527ea2c5c4a95f963e48ef90aa38c7b346054fdc8ee9957a2b55d205
Status: Downloaded newer image for node:24-slim
docker.io/library/node:24-slim
```

Read it from the top:

- **`Pulling from library/node`** is the repository. Docker filled in the `library` namespace for you.
- **Each line with an ID is a layer** being downloaded and unpacked.
- **`Already exists`** is layer sharing at work. This machine already had another image built on the same Debian base, so Docker skipped downloading that layer. On a fresh machine, you’d see `Pull complete` there instead.
- **`Digest`** is the image’s content fingerprint. A tag can be moved to a newer image later, but a digest always means exactly these bytes.
- **The last line** is the full name, with the registry and namespace filled in.

You don’t need to pull images by hand very often. `docker run` pulls the image it needs if it isn’t on your machine yet.

### Images you can trust

Anyone can publish to Docker Hub, so an image’s name alone doesn’t tell you who made it or whether it’s maintained. Docker Hub marks a few kinds of **trusted content** with badges, and these are the images to start from:

- **Docker Official Images** are a curated set of images for operating systems, language runtimes, and common tools: `ubuntu`, `alpine`, `node`, `python`, `mysql`, and more. They’re documented, follow Dockerfile best practices, and are updated regularly. They’re the `library` namespace, so they have the shortest names. Most people start here.
- **Docker Hardened Images** are minimal, production-ready base images that Docker maintains with near-zero known vulnerabilities, and that come with signed security metadata such as a software bill of materials (SBOM) and provenance. They live in their own registry, so their names start with `dhi.io`, as in `dhi.io/node`, and pulling them requires signing in with a free Docker account. They’re free and open source under Apache 2.0.
- **Verified Publisher images** come from commercial software vendors whose identity Docker has verified.
- **Docker-Sponsored Open Source images** come from open source projects in Docker’s sponsorship program.

Everything else on Docker Hub is community content. Much of it is excellent, but check who publishes it and how recently it was updated before you build on it.

### Check your understanding

1. **A read-only package of the files, runtime, and default command an app needs:** an image.
2. **A running process with its own filesystem:** a container.
3. **The place you push an image so others can pull it:** a registry.
4. **Brings its own operating system kernel:** none of these. That’s a virtual machine; containers share the host’s kernel.
5. **Changes when the app saves a new to-do:** the container, in its writable layer. The image doesn’t change.
6. **Holds repositories, each with tagged images:** a registry.

### Next

You know what a container is, what it starts from, and where that comes from. Now run one: Run your first container gets the to-do app’s image and runs it, so you can open the app in your browser and look inside the container while it runs.

Learning path · Step 1 of 4

#### Get started with Docker containers

1. What is a container? · You are here
2. Run your first container
3. Keep data with volumes and bind mounts
4. Run a multi-container app with Compose

Up next**Run your first container**Guide · 20 min

## Docker Engine security

There are four major areas to consider when reviewing Docker security:

 - The intrinsic security of the kernel and its support for namespaces and cgroups
 - The attack surface of the Docker daemon itself
 - Loopholes in the container configuration profile, either by default, or when customized by users.
 - The "hardening" security features of the kernel and how they interact with containers.

### Kernel namespaces

Docker containers are very similar to LXC containers, and they have similar security features. When you start a container with `docker run`, behind the scenes Docker creates a set of namespaces and control groups for the container.

Namespaces provide the first and most straightforward form of isolation. Processes running within a container cannot see, and even less affect, processes running in another container, or in the host system.

Each container also gets its own network stack, meaning that a container doesn't get privileged access to the sockets or interfaces of another container. Of course, if the host system is setup accordingly, containers can interact with each other through their respective network interfaces — just like they can interact with external hosts. When you specify public ports for your containers or use links then IP traffic is allowed between containers. They can ping each other, send/receive UDP packets, and establish TCP connections, but that can be restricted if necessary. From a network architecture point of view, all containers on a given Docker host are sitting on bridge interfaces. This means that they are just like physical machines connected through a common Ethernet switch; no more, no less.

How mature is the code providing kernel namespaces and private networking? Kernel namespaces were introduced between kernel version 2.6.15 and 2.6.26. This means that since July 2008 (date of the 2.6.26 release ), namespace code has been exercised and scrutinized on a large number of production systems. And there is more: the design and inspiration for the namespaces code are even older. Namespaces are actually an effort to reimplement the features of [OpenVZ]( https://en.wikipedia.org/wiki/OpenVZ) in such a way that they could be merged within the mainstream kernel. And OpenVZ was initially released in 2005, so both the design and the implementation are pretty mature.

### Control groups

Control Groups are another key component of Linux containers. They implement resource accounting and limiting. They provide many useful metrics, but they also help ensure that each container gets its fair share of memory, CPU, disk I/O; and, more importantly, that a single container cannot bring the system down by exhausting one of those resources.

So while they do not play a role in preventing one container from accessing or affecting the data and processes of another container, they are essential to fend off some denial-of-service attacks. They are particularly important on multi-tenant platforms, like public and private PaaS, to guarantee a consistent uptime (and performance) even when some applications start to misbehave.

Control Groups have been around for a while as well: the code was started in 2006, and initially merged in kernel 2.6.24.

### Docker daemon attack surface

Running containers (and applications) with Docker implies running the Docker daemon. This daemon requires `root` privileges unless you opt-in to Rootless mode, and you should therefore be aware of some important details.

First of all, only trusted users should be allowed to control your Docker daemon. This is a direct consequence of some powerful Docker features. Specifically, Docker allows you to share a directory between the Docker host and a guest container; and it allows you to do so without limiting the access rights of the container. This means that you can start a container where the `/host` directory is the `/` directory on your host; and the container can alter your host filesystem without any restriction. This is similar to how virtualization systems allow filesystem resource sharing. Nothing prevents you from sharing your root filesystem (or even your root block device) with a virtual machine.

This has a strong security implication: for example, if you instrument Docker from a web server to provision containers through an API, you should be even more careful than usual with parameter checking, to make sure that a malicious user cannot pass crafted parameters causing Docker to create arbitrary containers.

For this reason, the REST API endpoint (used by the Docker CLI to communicate with the Docker daemon) changed in Docker 0.5.2, and now uses a Unix socket instead of a TCP socket bound on 127.0.0.1 (the latter being prone to cross-site request forgery attacks if you happen to run Docker directly on your local machine, outside of a VM). You can then use traditional Unix permission checks to limit access to the control socket.

You can also expose the REST API over HTTP if you explicitly decide to do so. However, if you do that, be aware of the above mentioned security implications. Note that even if you have a firewall to limit accesses to the REST API endpoint from other hosts in the network, the endpoint can be still accessible from containers, and it can easily result in the privilege escalation. Therefore it is *mandatory* to secure API endpoints with HTTPS and certificates. Exposing the daemon API over HTTP without TLS is not permitted, and such a configuration causes the daemon to fail early on startup, see Unauthenticated TCP connections. It is also recommended to ensure that it is reachable only from a trusted network or VPN.

You can also use `DOCKER_HOST=ssh://USER@HOST` or `ssh -L /path/to/docker.sock:/var/run/docker.sock` instead if you prefer SSH over TLS.

The daemon is also potentially vulnerable to other inputs, such as image loading from either disk with `docker load`, or from the network with `docker pull`. As of Docker 1.3.2, images are now extracted in a chrooted subprocess on Linux/Unix platforms, being the first-step in a wider effort toward privilege separation. As of Docker 1.10.0, all images are stored and accessed by the cryptographic checksums of their contents, limiting the possibility of an attacker causing a collision with an existing image.

Finally, if you run Docker on a server, it is recommended to run exclusively Docker on the server, and move all other services within containers controlled by Docker. Of course, it is fine to keep your favorite admin tools (probably at least an SSH server), as well as existing monitoring/supervision processes, such as NRPE and collectd.

### Linux kernel capabilities

By default, Docker starts containers with a restricted set of capabilities. What does that mean?

Capabilities turn the binary "root/non-root" dichotomy into a fine-grained access control system. Processes (like web servers) that just need to bind on a port below 1024 do not need to run as root: they can just be granted the `net_bind_service` capability instead. And there are many other capabilities, for almost all the specific areas where root privileges are usually needed. This means a lot for container security.

Typical servers run several processes as `root`, including the SSH daemon, `cron` daemon, logging daemons, kernel modules, network configuration tools, and more. A container is different, because almost all of those tasks are handled by the infrastructure around the container:

 - SSH access are typically managed by a single server running on the Docker host
 - `cron`, when necessary, should run as a user process, dedicated and tailored for the app that needs its scheduling service, rather than as a platform-wide facility
 - Log management is also typically handed to Docker, or to third-party services like Loggly or Splunk
 - Hardware management is irrelevant, meaning that you never need to run `udevd` or equivalent daemons within containers
 - Network management happens outside of the containers, enforcing separation of concerns as much as possible, meaning that a container should never need to perform `ifconfig`, `route`, or ip commands (except when a container is specifically engineered to behave like a router or firewall, of course)

This means that in most cases, containers do not need "real" root privileges at all* And therefore, containers can run with a reduced capability set; meaning that "root" within a container has much less privileges than the real "root". For instance, it is possible to:

 - Deny all "mount" operations
 - Deny access to raw sockets (to prevent packet spoofing)
 - Deny access to some filesystem operations, like creating new device nodes, changing the owner of files, or altering attributes (including the immutable flag)
 - Deny module loading

This means that even if an intruder manages to escalate to root within a container, it is much harder to do serious damage, or to escalate to the host.

This doesn't affect regular web apps, but reduces the vectors of attack by malicious users considerably. By default Docker drops all capabilities except those needed, an allowlist instead of a denylist approach. You can see a full list of available capabilities in Linux manpages.

One primary risk with running Docker containers is that the default set of capabilities and mounts given to a container may provide incomplete isolation, either independently, or when used in combination with kernel vulnerabilities.

Docker supports the addition and removal of capabilities, allowing use of a non-default profile. This may make Docker more secure through capability removal, or less secure through the addition of capabilities. The best practice for users would be to remove all capabilities except those explicitly required for their processes.

### Docker Content Trust signature verification

Docker Engine can be configured to only run signed images. The Docker Content Trust signature verification feature is built directly into the `dockerd` binary. This is configured in the Dockerd configuration file.

To enable this feature, trustpinning can be configured in `daemon.json`, whereby only repositories signed with a user-specified root key can be pulled and run.

This feature provides more insight to administrators than previously available with the CLI for enforcing and performing image signature verification.

For more information on configuring Docker Content Trust Signature Verification, go to Content trust in Docker.

### Other kernel security features

Capabilities are just one of the many security features provided by modern Linux kernels. It is also possible to leverage existing, well-known systems like TOMOYO, AppArmor, SELinux, GRSEC, etc. with Docker.

While Docker currently only enables capabilities, it doesn't interfere with the other systems. This means that there are many different ways to harden a Docker host. Here are a few examples.

 - You can run a kernel with GRSEC and PAX. This adds many safety checks, both at compile-time and run-time; it also defeats many exploits, thanks to techniques like address randomization. It doesn't require Docker-specific configuration, since those security features apply system-wide, independent of containers.
 - If your distribution comes with security model templates for Docker containers, you can use them out of the box. For instance, we ship a template that works with AppArmor and Red Hat comes with SELinux policies for Docker. These templates provide an extra safety net (even though it overlaps greatly with capabilities).
 - You can define your own policies using your favorite access control mechanism.

Just as you can use third-party tools to augment Docker containers, including special network topologies or shared filesystems, tools exist to harden Docker containers without the need to modify Docker itself.

As of Docker 1.10 User Namespaces are supported directly by the docker daemon. This feature allows for the root user in a container to be mapped to a non uid-0 user outside the container, which can help to mitigate the risks of container breakout. This facility is available but not enabled by default.

Refer to the daemon command in the command line reference for more information on this feature. Additional information on the implementation of User Namespaces in Docker can be found in this blog post.

### Conclusions

Docker containers are, by default, quite secure; especially if you run your processes as non-privileged users inside the container.

You can add an extra layer of safety by enabling AppArmor, SELinux, GRSEC, or another appropriate hardening system.

If you think of ways to make docker more secure, we welcome feature requests, pull requests, or comments on the Docker community forums.

### Related information

* Use trusted images
* Seccomp security profiles for Docker
* AppArmor security profiles for Docker
* On the Security of Containers (2014)
* Docker swarm mode overlay network security model

## About this document

Topic: Docker and containerization. Publisher: Docker documentation (docs.docker.com). License: Apache-2.0 (docker/docs repository).

Sources:

- https://docs.docker.com/get-started/docker-concepts/the-basics/what-is-a-container/
- https://docs.docker.com/engine/security/

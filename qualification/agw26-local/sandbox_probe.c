#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/audit.h>
#include <linux/capability.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <unistd.h>
#define ALLOW(s) BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K, __NR_##s,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ALLOW)
static void must(int x,const char *s){if(!x){perror(s);exit(1);}}
static void lim(int id,rlim_t v){struct rlimit r={v,v};must(setrlimit(id,&r)==0,"rlimit");}
static void policy(void){
 lim(RLIMIT_CPU,1);lim(RLIMIT_AS,64*1024*1024);lim(RLIMIT_FSIZE,65536);lim(RLIMIT_NOFILE,16);lim(RLIMIT_CORE,0);
 for(int i=0;i<64;i++){if(prctl(PR_CAPBSET_DROP,i,0,0,0)<0&&errno!=EINVAL)must(0,"cap bounding");}
 struct __user_cap_header_struct h={_LINUX_CAPABILITY_VERSION_3,0};struct __user_cap_data_struct d[2]={{0}};
 must(syscall(SYS_capset,&h,d)==0,"capset");must(prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0)==0,"nnp");
 struct sock_filter f[]={BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,arch)),BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,AUDIT_ARCH_X86_64,1,0),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_KILL_PROCESS),BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,nr)),ALLOW(read),ALLOW(write),ALLOW(openat),ALLOW(close),ALLOW(fstat),ALLOW(newfstatat),ALLOW(lseek),ALLOW(brk),ALLOW(mmap),ALLOW(munmap),ALLOW(mprotect),ALLOW(exit),ALLOW(exit_group),ALLOW(getpid),ALLOW(getuid),ALLOW(getrlimit),ALLOW(prlimit64),ALLOW(rt_sigreturn),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|EPERM)};
 struct sock_fprog p={(unsigned short)(sizeof f/sizeof f[0]),f};must(prctl(PR_SET_SECCOMP,SECCOMP_MODE_FILTER,&p)==0,"seccomp");
}
int main(int argc,char **argv){must(argc==2,"arg");policy();if(!strcmp(argv[1],"cpu")){volatile unsigned long k=0;for(;;)k++;} if(!strcmp(argv[1],"memory")){void *p=malloc(128*1024*1024);must(!p,"memory limit");puts("memory_128MiB_denied");return 0;}
 int fd=open("/input",O_RDONLY);must(fd>=0,"read fixture");char b[64]={0};int n=read(fd,b,63);must(n>0,"read data");close(fd);
 must(open("/input",O_WRONLY|O_TRUNC)<0,"readonly input");must(open("/outside-witness",O_RDONLY)<0,"host root denied");must(open("/../outside-witness",O_RDONLY)<0,"traversal denied");must(open("/proc/self/status",O_RDONLY)<0,"proc denied");must(open("/peer/result",O_RDONLY)<0,"peer denied");must(socket(AF_INET,SOCK_STREAM,0)<0&&errno==EPERM,"socket denied");must(syscall(SYS_clone,0,0,0,0,0)<0&&errno==EPERM,"clone denied");must(syscall(SYS_mount,0,0,0,0,0)<0&&errno==EPERM,"mount denied");
 fd=open("/output/result",O_WRONLY|O_CREAT|O_EXCL,0600);must(fd>=0,"write authorized");must(write(fd,b,n)==n,"result write");close(fd);printf("PASS: input=%s pid=%d readonly, host, traversal, proc, peer, network, clone, mount denied; scoped output allowed\n",b,getpid());return 0;}
